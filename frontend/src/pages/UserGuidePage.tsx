import { useState } from 'react'
import { Icon } from '../components/ui/Icon'
import { t } from '../utils/i18n'
import '../styles/user-guide.css'

const topics = [
  {
    id: 'projects',
    icon: 'grid',
    title: 'Bắt đầu với dự án',
    steps: [
      'Chọn một dự án ở thanh bên để mở bảng công việc.',
      'Bấm dấu + cạnh mục Dự án để tạo dự án mới. Nhập tên, mã dự án và lưu.',
      'Dùng Bảng để theo dõi trạng thái, Danh sách để xem công việc theo hàng và Lịch để xem hạn công việc và cuộc họp.',
    ],
  },
  {
    id: 'tasks',
    icon: 'check',
    title: 'Quản lý công việc',
    steps: [
      'Trong dự án, bấm Tạo công việc. Nhập tiêu đề, mô tả, ngày bắt đầu và hạn chót.',
      'Chọn người thực hiện, loại công việc, độ ưu tiên và trạng thái. Bạn có thể giao cho nhiều thành viên.',
      'Mở chi tiết hoặc kéo thẻ qua cột khác để cập nhật trạng thái. Nếu cần chọn người duyệt hoặc nhập lý do quá hạn, làm theo yêu cầu trên màn hình.',
      'Mở Công việc của tôi để xem việc được giao, việc quá hạn và các hạn chót sắp tới.',
    ],
  },
  {
    id: 'team',
    icon: 'users',
    title: 'Thành viên và cuộc họp',
    steps: [
      'Mở dự án, bấm Mời thành viên, nhập email và chọn vai trò trước khi gửi.',
      'Người nhận mở lời mời trong email, đăng nhập hoặc đăng ký bằng đúng email đó rồi bấm Chấp nhận.',
      'Bấm Tạo meeting để nhập tiêu đề, ngày giờ, địa điểm và link tham gia. Mở tab Lịch để xem cuộc họp.',
      'Người có quyền quản lý công việc có thể dùng /delete-meeting trong chatbot để chọn và xác nhận hủy cuộc họp.',
    ],
  },
  {
    id: 'time',
    icon: 'clock',
    title: 'Timesheet và tiến độ',
    steps: [
      'Mở Timesheet và bấm Thêm bản ghi mới. Chọn dự án, công việc, ngày và số giờ đã làm.',
      'Đánh dấu OT nếu là giờ làm thêm. Bạn có thể ghi chú trước khi lưu.',
      'Lọc bản ghi theo ngày hoặc dự án. Trong dự án, mở Tiến độ để xem tình trạng công việc của nhóm.',
    ],
  },
  {
    id: 'chat',
    icon: 'comment',
    title: 'Chatbot và tài liệu',
    steps: [
      'Vào Cấu hình dự án, chọn Tài liệu và tải PDF hoặc DOCX lên. Chờ tài liệu xử lý xong trước khi đặt câu hỏi.',
      'Để hỏi tài liệu, mở menu tài khoản, vào Cài đặt và lưu API key Gemini hoặc OpenRouter của bạn.',
      'Mở chatbot của dự án. Gõ /chat rồi nhập câu hỏi hoặc nhập câu hỏi ngay sau /chat. Bạn có thể thu hẹp phạm vi về tài liệu đã chọn.',
      'Các lệnh quản lý dùng quyền TaskFlow của tài khoản đang đăng nhập.',
    ],
  },
  {
    id: 'account',
    icon: 'settings',
    title: 'Tài khoản và cài đặt',
    steps: [
      'Mở menu tài khoản và chọn Hồ sơ cá nhân để cập nhật thông tin hoặc đổi mật khẩu.',
      'Trong Cài đặt, chọn Tiếng Việt hoặc English và giao diện Sáng hoặc Tối. Bấm Lưu thay đổi để áp dụng.',
      'Nếu mở lời mời bằng email khác, chọn Đổi tài khoản. Nếu email được mời chưa có tài khoản, chọn Đăng ký.',
    ],
  },
]

const commandExamples = [
  { commands: ['/help'], description: 'Xem danh sách lệnh hiện có.' },
  { commands: ['/create-task', '/create-meeting'], description: 'Trả lời từng câu hỏi để tạo công việc hoặc cuộc họp.' },
  { commands: ['/delete-task', '/delete-meeting'], description: 'Chọn mục rồi xác nhận xóa công việc hoặc hủy cuộc họp.' },
  { commands: ['/my-task', '/my-task all'], description: 'Xem việc còn lại trong dự án đang mở hoặc tất cả dự án bạn có quyền xem.' },
  { commands: ['/members', '/add-member'], description: 'Xem thành viên hoặc gửi lời mời vào dự án.' },
  { commands: ['/cancel'], description: 'Dừng thao tác đang thực hiện hoặc thoát chế độ hỏi tài liệu.' },
]

export function UserGuidePage() {
  const [topic, setTopic] = useState(topics[0])

  return (
    <main className="page user-guide">
      <h1>{t('Hướng dẫn sử dụng')}</h1>
      <div className="user-guide__layout">
        <nav className="user-guide__topics" aria-label={t('Chủ đề hướng dẫn')}>
          {topics.map((item) => (
            <button key={item.id} type="button" aria-pressed={topic.id === item.id} aria-controls="guide-topic"
              onClick={() => setTopic(item)}>
              <Icon name={item.icon} size={18} />
              <span>{t(item.title)}</span>
            </button>
          ))}
        </nav>
        <section className="user-guide__topic" id="guide-topic" aria-labelledby="guide-topic-title">
          <h2 id="guide-topic-title">{t(topic.title)}</h2>
          <ol className="user-guide__steps">
            {topic.steps.map((step) => <li key={step}>{t(step)}</li>)}
          </ol>
          {topic.id === 'chat' && (
            <>
              <h3>{t('Lệnh chatbot thường dùng')}</h3>
              <dl className="user-guide__commands">
                {commandExamples.map(({ commands, description }) => (
                  <div key={commands[0]}>
                    <dt>{commands.map((command) => <code key={command}>{command}</code>)}</dt>
                    <dd>{t(description)}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </section>
      </div>
    </main>
  )
}
