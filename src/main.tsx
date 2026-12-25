import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import AdminApp from './AdminApp.tsx';
import './index.css';

const isAdminRoute = window.location.pathname === '/admin' || window.location.pathname === '/admin/';
createRoot(document.getElementById('root')!).render(isAdminRoute ? <AdminApp /> : <App />);
