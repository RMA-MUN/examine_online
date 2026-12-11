import { render, screen } from '@testing-library/react';
import App from './App';
import useAuthStore from './store/auth';
import type { UserRole } from './types/user';

vi.mock('./pages/Dashboard', () => ({
  __esModule: true,
  default: () => <div>Dashboard Page</div>,
}));
vi.mock('./pages/Admin/UserManage', () => ({
  __esModule: true,
  default: () => <div>UserManage Page</div>,
}));
vi.mock('./pages/Admin/ClassManage', () => ({
  __esModule: true,
  default: () => <div>ClassManage Page</div>,
}));
vi.mock('./pages/Admin/TeacherSubjectManage', () => ({
  __esModule: true,
  default: () => <div>TeacherSubjectManage Page</div>,
}));
vi.mock('./pages/Teacher/ExamEdit', () => ({
  __esModule: true,
  default: () => <div>ExamEdit Page</div>,
}));
vi.mock('./pages/Teacher/Grading', () => ({
  __esModule: true,
  default: () => <div>Grading Page</div>,
}));
vi.mock('./pages/Teacher/CourseManage', () => ({
  __esModule: true,
  default: () => <div>CourseManage Page</div>,
}));

const originalFetchUser = useAuthStore.getState().fetchUser;

const setupAuth = (role: UserRole) => {
  useAuthStore.setState({
    token: 'test-token',
    user: {
      id: 1,
      username: `user-${role}`,
      role,
      name: `User ${role}`,
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    fetchUser: vi.fn().mockResolvedValue(undefined),
  });
};

beforeEach(() => {
  localStorage.clear();
  window.history.pushState({}, '', '/');
  useAuthStore.setState({
    token: null,
    user: null,
    fetchUser: originalFetchUser,
  });
});

test('renders login page brand slogan', async () => {
  render(<App />);
  expect(await screen.findByText('在线考试与阅卷系统')).toBeInTheDocument();
});

test('uses one equal responsive label column for login fields', async () => {
  render(<App />);

  const usernameLabel = await screen.findByText('用户名');
  const passwordLabel = screen.getByText('密码');
  const usernameColumn = usernameLabel.closest('.ant-form-item-label');
  const passwordColumn = passwordLabel.closest('.ant-form-item-label');

  expect(usernameColumn).toHaveStyle({ flex: '0 0 4em' });
  expect(passwordColumn).toHaveStyle({ flex: '0 0 4em' });
});

test.each(['/users', '/classes', '/teacher-subjects'])(
  'redirects non-admin role from %s to /dashboard',
  async (path) => {
    setupAuth('teacher');
    window.history.pushState({}, '', path);
    render(<App />);
    expect(await screen.findByText('Dashboard Page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
  }
);

test.each([
  ['/users', 'UserManage Page'],
  ['/classes', 'ClassManage Page'],
  ['/teacher-subjects', 'TeacherSubjectManage Page'],
])('allows admin to access %s', async (path, text) => {
  setupAuth('admin');
  window.history.pushState({}, '', path);
  render(<App />);
  expect(await screen.findByText(text)).toBeInTheDocument();
});

test.each(['/exams/new', '/exams/12/edit', '/grading', '/courses'])(
  'redirects student from %s to /dashboard',
  async (path) => {
    setupAuth('student');
    window.history.pushState({}, '', path);
    render(<App />);
    expect(await screen.findByText('Dashboard Page')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/dashboard');
  }
);

test.each([
  ['/exams/new', 'ExamEdit Page'],
  ['/exams/12/edit', 'ExamEdit Page'],
  ['/grading', 'Grading Page'],
  ['/courses', 'CourseManage Page'],
])('allows teacher to access %s', async (path, text) => {
  setupAuth('teacher');
  window.history.pushState({}, '', path);
  render(<App />);
  expect(await screen.findByText(text)).toBeInTheDocument();
});
