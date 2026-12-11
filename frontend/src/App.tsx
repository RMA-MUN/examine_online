import React, { useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { App as AntdApp, ConfigProvider, theme as antdTheme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import Login from './pages/Login';
import MingjianLayout from './components/MingjianLayout';
import useAuthStore from './store/auth';
import useThemeStore, { applyThemeMode } from './store/theme';
import { getMingjianAntdTokens, MINGJIAN_DARK, MINGJIAN_LIGHT } from './theme/mingjian';
import type { Role } from './store/navigation';

// 管理员页面
import UserManage from './pages/Admin/UserManage';
import ClassManage from './pages/Admin/ClassManage';
import TeacherSubjectManage from './pages/Admin/TeacherSubjectManage';

// 老师页面
import ExamManage from './pages/Teacher/ExamManage';
import ExamEdit from './pages/Teacher/ExamEdit';
import CourseManage from './pages/Teacher/CourseManage';
import Grading from './pages/Teacher/Grading';

// 个人信息
import Profile from './pages/Profile';

// 学生页面
import ExamList from './pages/Student/ExamList';
import ExamTaking from './pages/Student/ExamTaking';
import MyRecords from './pages/Student/MyRecords';

// 仪表盘
import Dashboard from './pages/Dashboard';

// 考试监控与防作弊
import Proctoring from './pages/Proctoring';

// 题库与组卷
import QuestionBank from './pages/QuestionBank';

// 成绩分析与报表
import Analytics from './pages/Analytics';

// 系统管理 Tabs 收敛（/users|/classes|/teacher-subjects 保留独立路由，Tabs 内链过去）
import Admin from './pages/Admin';

import type { ReactNode } from 'react';

const PrivateRoute = ({ children }: { children: ReactNode }) => {
  const token = useAuthStore((state) => state.token);
  return token ? <>{children}</> : <Navigate to="/login" replace />;
};

// 根据角色渲染 /exams：管理员/老师进入考试管理，学生进入考试列表
const ExamsPage = () => {
  const user = useAuthStore((state) => state.user);
  return user?.role === 'student' ? <ExamList /> : <ExamManage />;
};

const RequireRole = ({ roles, children }: { roles: Role[]; children: ReactNode }) => {
  const user = useAuthStore((state) => state.user);
  const token = useAuthStore((state) => state.token);
  if (token && !user) return null;
  if (!user) return <>{children}</>;
  return roles.includes(user.role) ? <>{children}</> : <Navigate to="/dashboard" replace />;
};

function App() {
  const { fetchUser, token } = useAuthStore();
  const mode = useThemeStore((state) => state.mode);
  const isDark = mode === 'dark';

  useEffect(() => {
    if (token) {
      fetchUser();
    }
  }, [token, fetchUser]);

  // store 初始化时已确定 mode，这里把它同步到 <html> 上驱动 CSS 变量
  useEffect(() => {
    applyThemeMode(mode);
  }, [mode]);

  // 明鉴「书院纸墨」主题令牌：主色 / 纸面 / 侧栏底色统一由此产出
  const mjTokens = getMingjianAntdTokens(mode);
  const palette = isDark ? MINGJIAN_DARK : MINGJIAN_LIGHT;

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: isDark ? antdTheme.darkAlgorithm : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: mjTokens.token.colorPrimary,
          colorInfo: mjTokens.token.colorInfo,
          colorSuccess: isDark ? '#57B88F' : '#246A4D',
          colorWarning: isDark ? '#E09B43' : '#C4721C',
          colorError: isDark ? '#E06A58' : '#B83B2A',
          colorTextBase: palette.text,
          colorBgBase: palette.surfaceBg,
          colorBgLayout: palette.contentBg,
          colorBorder: palette.border,
          borderRadius: 8,
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', sans-serif",
        },
        components: {
          Layout: {
            siderBg: mjTokens.layout.siderBg,
            headerBg: palette.surfaceBg,
            headerHeight: 64,
            bodyBg: palette.contentBg,
          },
          Menu: {
            darkItemBg: MINGJIAN_DARK.siderBg,
            darkItemColor: MINGJIAN_DARK.textSecondary,
            darkItemHoverBg: '#252420',
            darkItemHoverColor: MINGJIAN_DARK.text,
            // 兜底白字态用深黛青保证对比度；MingjianLayout 中统一覆盖为柔和底 + 书签竖条
            darkItemSelectedBg: MINGJIAN_LIGHT.primary,
            darkItemSelectedColor: '#FFFFFF',
            itemBorderRadius: 8,
            itemMarginInline: 8,
          },
          Card: { borderRadiusLG: 12 },
          Button: { borderRadius: 8, borderRadiusLG: 8, borderRadiusSM: 6 },
          Checkbox: {
            colorPrimary: isDark ? MINGJIAN_DARK.solidPrimary : MINGJIAN_LIGHT.primary,
            colorPrimaryHover: isDark ? '#28524D' : MINGJIAN_LIGHT.primaryHover,
          },
          Radio: {
            colorPrimary: isDark ? MINGJIAN_DARK.solidPrimary : MINGJIAN_LIGHT.primary,
            colorPrimaryHover: isDark ? '#28524D' : MINGJIAN_LIGHT.primaryHover,
          },
          Switch: {
            colorPrimary: isDark ? MINGJIAN_DARK.solidPrimary : MINGJIAN_LIGHT.primary,
            colorPrimaryHover: isDark ? '#28524D' : MINGJIAN_LIGHT.primaryHover,
          },
          Input: { borderRadius: 8, borderRadiusLG: 8, borderRadiusSM: 6 },
          Select: { borderRadius: 8, borderRadiusLG: 8, borderRadiusSM: 6 },
          Modal: { borderRadiusLG: 16 },
          Table: {
            headerBg: isDark ? MINGJIAN_DARK.sunkenBg : MINGJIAN_LIGHT.siderBg,
            headerSplitColor: palette.border,
          },
          Tag: { borderRadiusSM: 6 },
        },
      }}
    >
      <AntdApp>
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/" element={<PrivateRoute><MingjianLayout /></PrivateRoute>}>
              <Route index element={<Navigate to="/dashboard" replace />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="users" element={<RequireRole roles={['admin']}><UserManage /></RequireRole>} />
              <Route path="classes" element={<RequireRole roles={['admin']}><ClassManage /></RequireRole>} />
              <Route path="teacher-subjects" element={<RequireRole roles={['admin']}><TeacherSubjectManage /></RequireRole>} />
              <Route path="exams" element={<ExamsPage />} />
              <Route path="exams/new" element={<RequireRole roles={['teacher', 'admin']}><ExamEdit /></RequireRole>} />
              <Route path="exams/:examId/edit" element={<RequireRole roles={['teacher', 'admin']}><ExamEdit /></RequireRole>} />
              <Route path="exams/:examId/take" element={<ExamTaking />} />
              <Route path="my-records" element={<MyRecords />} />
              <Route path="courses" element={<RequireRole roles={['teacher', 'admin']}><CourseManage /></RequireRole>} />
              <Route path="grading" element={<RequireRole roles={['teacher', 'admin']}><Grading /></RequireRole>} />
              <Route path="proctoring" element={<RequireRole roles={['teacher', 'admin']}><Proctoring /></RequireRole>} />
              <Route path="question-bank" element={<RequireRole roles={['teacher', 'admin']}><QuestionBank /></RequireRole>} />
              <Route path="analytics" element={<RequireRole roles={['teacher', 'admin']}><Analytics /></RequireRole>} />
              <Route path="admin" element={<RequireRole roles={['admin']}><Admin /></RequireRole>} />
              <Route path="profile" element={<Profile />} />
              <Route path="*" element={<Navigate to="/dashboard" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AntdApp>
    </ConfigProvider>
  );
}

export default App;
