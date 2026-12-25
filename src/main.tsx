import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const AdminApp = lazy(() => import('./AdminApp.tsx'));
const isAdminRoute = window.location.pathname === '/admin' || window.location.pathname === '/admin/';
const root = createRoot(document.getElementById('root')!);

root.render(
  isAdminRoute ? (
    <Suspense fallback={<div className="min-h-screen grid place-items-center text-sm text-slate-500">Загрузка административной зоны…</div>}>
      <AdminApp />
    </Suspense>
  ) : (
    <App />
  ),
);
