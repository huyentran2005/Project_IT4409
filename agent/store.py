"""Index document text in Qdrant and add provider-specific vectors on demand."""

import logging
import uuid
from functools import partial
from pathlib import Path

import httpx
from qdrant_client import QdrantClient, models
from qdrant_client.http.exceptions import UnexpectedResponse

from .chunking import make_chunks
from .config import settings
from .loaders import read_document
from .providers import GEMINI_API, GEMINI_EMBEDDING_MODEL, OPENROUTER_API, provider_for_key

logger = logging.getLogger(__name__)
GEMINI_VECTOR = "gemini_embedding_2"
GEMINI_DIMENSION = 768
OPENROUTER_VECTOR = "dense"
EMBEDDING_BATCH_SIZE = 32


def project_collection_name(project_id: str) -> str:
    return f"{settings.collection}_{project_id.replace('-', '')}"


def _source_condition(source: str) -> models.FieldCondition:
    return models.FieldCondition(key="source", match=models.MatchValue(value=source))


def _gemini_vectors(http: httpx.Client, api_key: str, texts: list[str]) -> list[list[float]]:
    response = http.post(
        f"{GEMINI_API}/{GEMINI_EMBEDDING_MODEL}:batchEmbedContents",
        headers={"x-goog-api-key": api_key},
        json={"requests": [
            {
                "model": f"models/{GEMINI_EMBEDDING_MODEL}",
                "content": {"parts": [{"text": text}]},
                "outputDimensionality": GEMINI_DIMENSION,
            }
            for text in texts
        ]},
    )
    response.raise_for_status()
    return [item["values"] for item in response.json()["embeddings"]]


def _openrouter_vectors(
    http: httpx.Client, api_key: str, texts: list[str], input_type: str,
) -> list[list[float]]:
    response = http.post(
        f"{OPENROUTER_API}/embeddings",
        headers={"Authorization": f"Bearer {api_key}"},
        json={"model": settings.embedding_model, "input": texts, "input_type": input_type},
    )
    response.raise_for_status()
    return [
        item["embedding"]
        for item in sorted(response.json()["data"], key=lambda item: item["index"])
    ]


def _openrouter_rerank(
    http: httpx.Client, api_key: str, question: str, matches: list[dict], top_k: int,
) -> list[dict]:
    if not matches:
        return []
    response = http.post(
        f"{OPENROUTER_API}/rerank",
        headers={"Authorization": f"Bearer {api_key}"},
        json={
            "model": settings.rerank_model,
            "query": question,
            "documents": [match["text"] for match in matches],
            "top_n": min(top_k, len(matches)),
        },
    )
    response.raise_for_status()
    ranked = []
    for item in response.json()["results"]:
        index = item.get("index")
        if isinstance(index, int) and 0 <= index < len(matches):
            match = matches[index]
            ranked.append({**match, "score": item.get("relevance_score", match["score"])})
    return ranked


class VectorStore:
    def __init__(self) -> None:
        self.client = QdrantClient(url=settings.qdrant_url, api_key=settings.qdrant_key)

    def _ensure_collection(self, collection: str) -> None:
        if not self.client.collection_exists(collection):
            try:
                self.client.create_collection(
                    collection_name=collection,
                    vectors_config={
                        GEMINI_VECTOR: models.VectorParams(
                            size=GEMINI_DIMENSION, distance=models.Distance.COSINE,
                        ),
                    },
                )
            except UnexpectedResponse as exc:
                if exc.status_code not in {400, 409} or not self.client.collection_exists(collection):
                    raise

        if "text" not in self.client.get_collection(collection).payload_schema:
            self.client.create_payload_index(
                collection_name=collection,
                field_name="text",
                field_schema=models.TextIndexParams(type=models.TextIndexType.TEXT, scoring=True),
                wait=True,
            )

    def _ensure_vector(self, collection: str, name: str, dimension: int) -> None:
        vectors = self.client.get_collection(collection).config.params.vectors or {}
        if name not in vectors:
            try:
                self.client.create_vector_name(
                    collection_name=collection,
                    vector_name=name,
                    vector_name_config=models.DenseVectorNameConfig(
                        dense=models.DenseVectorConfig(size=dimension, distance=models.Distance.COSINE),
                    ),
                )
            except UnexpectedResponse as exc:
                vectors = self.client.get_collection(collection).config.params.vectors or {}
                if exc.status_code not in {400, 409} or name not in vectors:
                    raise

    def _index_missing(
        self, collection: str, vector_name: str, query_filter: models.Filter, embed_documents,
    ) -> None:
        pending, _ = self.client.scroll(
            collection_name=collection,
            scroll_filter=models.Filter(
                must=query_filter.must,
                must_not=[models.HasVectorCondition(has_vector=vector_name)],
            ),
            limit=EMBEDDING_BATCH_SIZE,
            with_payload=["text", "source_name"],
        )
        if not pending:
            return

        documents = [point.payload or {} for point in pending]
        vectors = embed_documents(documents)
        if len(vectors) != len(pending):
            raise ValueError("Embedding service returned a different number of vectors than requested.")
        try:
            self.client.update_vectors(
                collection_name=collection,
                points=[
                    models.PointVectors(id=point.id, vector={vector_name: vector})
                    for point, vector in zip(pending, vectors, strict=True)
                ],
                wait=True,
            )
        except UnexpectedResponse as exc:
            # A document can be deleted or replaced while embeddings are generated.
            if exc.status_code != 404:
                raise

    def is_ready(self) -> bool:
        return self.client.get_collections() is not None

    def ingest(
        self,
        path: Path,
        *,
        source: str | None = None,
        source_name: str | None = None,
        project_id: str | None = None,
        collection_name: str | None = None,
    ) -> int:
        """Store searchable text without using any model API key."""
        collection = collection_name or settings.collection
        chunks = make_chunks(read_document(path))
        if not chunks:
            return 0
        self._ensure_collection(collection)
        source = source or str(path.resolve())
        title = source_name or path.name
        points = []
        for index, chunk in enumerate(chunks):
            # Include content so delayed updates cannot attach old vectors to new text.
            point_id = uuid.uuid5(uuid.NAMESPACE_URL, f"{source}:{index}:{title}:{chunk!r}")
            points.append(models.PointStruct(
                id=str(point_id),
                vector={},
                payload={
                    **chunk,
                    "source": source,
                    "source_name": title,
                    "chunk": index,
                    **({"project_id": project_id} if project_id else {}),
                },
            ))
        for start in range(0, len(points), 64):
            self.client.upsert(
                collection, points=points[start:start + 64], wait=True,
                update_mode=models.UpdateMode.INSERT_ONLY,
            )
        self.client.delete(
            collection,
            points_selector=models.FilterSelector(filter=models.Filter(
                must=[_source_condition(source)],
                must_not=[models.HasIdCondition(has_id=[point.id for point in points])],
            )),
            wait=True,
        )
        return len(points)

    def delete_source(self, source: str, collection_name: str) -> None:
        if self.client.collection_exists(collection_name):
            self.client.delete(
                collection_name,
                points_selector=models.FilterSelector(filter=models.Filter(must=[_source_condition(source)])),
                wait=True,
            )

    def search(
        self, questions: list[str], top_k: int, collection_name: str | None = None,
        source_filter: list[str] | None = None, *, api_key: str,
    ) -> list[dict]:
        """Use the supplied provider for dense retrieval and fuse it with BM25."""
        collection = collection_name or settings.collection
        if not questions or source_filter == [] or not self.client.collection_exists(collection):
            return []

        query_filter = models.Filter(must=[
            models.FieldCondition(key="source", match=models.MatchAny(any=source_filter)),
        ] if source_filter is not None else None)
        gemini = provider_for_key(api_key) == "gemini"
        vector_name = GEMINI_VECTOR if gemini else OPENROUTER_VECTOR
        results = []
        with httpx.Client(timeout=30) as http:
            if gemini:
                embed = partial(_gemini_vectors, http, api_key)
                queries = embed([f"task: question answering | query: {question}" for question in questions])

                def embed_documents(documents):
                    return embed([
                        f"title: {doc.get('source_name') or 'none'} | text: {doc['text']}"
                        for doc in documents
                    ])
            else:
                embed = partial(_openrouter_vectors, http, api_key)
                queries = embed(questions, "search_query")

                def embed_documents(documents):
                    return embed([doc["text"] for doc in documents], "search_document")

            if len(queries) != len(questions):
                raise ValueError("Embedding service returned a different number of query vectors than requested.")
            self._ensure_vector(collection, vector_name, len(queries[0]))
            try:
                self._index_missing(collection, vector_name, query_filter, embed_documents)
            except httpx.HTTPStatusError as exc:
                if exc.response.status_code != 429:
                    raise
                logger.info("Document embedding quota reached; searching text and cached vectors")

            candidate_k = top_k if gemini else top_k * 3
            for question, query in zip(questions, queries, strict=True):
                response = self.client.query_points(
                    collection_name=collection,
                    prefetch=[
                        models.Prefetch(query=query, using=vector_name, filter=query_filter, limit=top_k * 3),
                        models.Prefetch(
                            query=models.TextQuery(text=question), using="text",
                            filter=query_filter, limit=top_k * 3,
                        ),
                    ],
                    query=models.FusionQuery(fusion=models.Fusion.RRF),
                    limit=candidate_k,
                    with_payload=True,
                )
                matches = [{**(point.payload or {}), "score": point.score} for point in response.points]
                if not gemini:
                    try:
                        matches = _openrouter_rerank(http, api_key, question, matches, top_k)
                    except (httpx.HTTPError, KeyError, TypeError, ValueError):
                        logger.warning("OpenRouter rerank failed; using Qdrant RRF order")
                results.extend(matches[:top_k])
        return results


store = VectorStore()
