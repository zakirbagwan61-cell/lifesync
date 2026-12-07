import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import AuthRoot from './auth/AuthRoot'
import { AppProvider } from './context/AppContext'
import { ConfirmProvider } from './context/ConfirmContext'
import { ToastProvider } from './context/ToastContext'
import ErrorBoundary from './components/common/ErrorBoundary'
import { DATA_SOURCES, resolveDataSource } from './data/dataSource'
import App from './App'
import './styles/index.css'
import './styles/components.css'
import './styles/charts.css'
import './styles/insights.css'
import './styles/feedback.css'
import './styles/auth.css'

const apiMode = resolveDataSource(import.meta.env.VITE_DATA_SOURCE) === DATA_SOURCES.API

// ErrorBoundary catches crashes, BrowserRouter enables routing,
// AuthRoot asks for sign-in first in API mode (and does nothing in the default LocalStorage mode),
// AppProvider shares app data, ConfirmProvider powers the "Are you sure?" popups,
// ToastProvider powers the small "Undo" messages.
createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary apiMode={apiMode}>
      <BrowserRouter>
        <AuthRoot>
          <AppProvider>
            <ConfirmProvider>
              <ToastProvider>
                <App />
              </ToastProvider>
            </ConfirmProvider>
          </AppProvider>
        </AuthRoot>
      </BrowserRouter>
    </ErrorBoundary>
  </StrictMode>
)