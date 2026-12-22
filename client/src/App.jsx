import React from 'react';
import { AppLayout } from './layout/AppLayout';
import { AppRoutes } from './routes';
import { AuthModalProvider } from './providers/AuthModalProvider';
import { ForcePasswordChange } from './components/auth/ForcePasswordChange';

export default function App() {
  return (
    <AuthModalProvider>
      <AppLayout>
        <AppRoutes />
      </AppLayout>
      <ForcePasswordChange />
    </AuthModalProvider>
  );
}
