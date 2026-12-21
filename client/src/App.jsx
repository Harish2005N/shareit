import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './context/AuthContext.jsx';
import { SyncProvider } from './context/SyncContext.jsx';
import AppLayout from './layouts/AppLayout.jsx';
import { PageSpinner } from './components/ui.jsx';
import Landing from './pages/Landing.jsx';
import { Login, Register } from './pages/AuthPages.jsx';
import Dashboard from './pages/Dashboard.jsx';
import ClipboardPage from './pages/ClipboardPage.jsx';
import FilesPage from './pages/FilesPage.jsx';
import DevicesPage from './pages/DevicesPage.jsx';
import PairingPage from './pages/PairingPage.jsx';
import PairJoin from './pages/PairJoin.jsx';
import ReceivePage from './pages/ReceivePage.jsx';
import ActivityPage from './pages/ActivityPage.jsx';
import SettingsPage from './pages/SettingsPage.jsx';

function Protected() {
  const { user, loading } = useAuth();
  if (loading) return <PageSpinner />;
  if (!user) return <Navigate to="/login" replace />;
  return (
    <SyncProvider>
      <AppLayout />
    </SyncProvider>
  );
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/pair" element={<PairJoin />} />
      <Route path="/receive" element={<ReceivePage />} />
      <Route element={<Protected />}>
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/clipboard" element={<ClipboardPage />} />
        <Route path="/files" element={<FilesPage />} />
        <Route path="/devices" element={<DevicesPage />} />
        <Route path="/pairing" element={<PairingPage />} />
        <Route path="/activity" element={<ActivityPage />} />
        <Route path="/settings" element={<SettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
