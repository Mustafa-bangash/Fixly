import React, { createContext, useContext, useState, useEffect } from 'react'
import { INITIAL_M, INITIAL_LOG } from '../data/mockAdminData'

const AdminContext = createContext()

export function AdminProvider({ children }) {
  const [theme, setThemeState] = useState(() => {
    return localStorage.getItem('fixly-admin-theme') || 'dark'
  })

  const [isAuthenticated, setIsAuthenticated] = useState(() => {
    return localStorage.getItem('fixly-admin-auth') === 'true'
  })

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [tables, setTables] = useState(INITIAL_M)
  const [logs, setLogs] = useState(INITIAL_LOG)
  const [internalNotes, setInternalNotes] = useState({})
  const [activeDrawer, setActiveDrawer] = useState(null)
  const [modalConfig, setModalConfig] = useState(null)
  const [toastMessage, setToastMessage] = useState(null)

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('fixly-admin-theme', theme)
  }, [theme])

  const toggleTheme = () => {
    setThemeState((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }

  const login = (email, password) => {
    if (email.trim() === 'admin@fixly.pk' && password === 'admin123') {
      setIsAuthenticated(true)
      localStorage.setItem('fixly-admin-auth', 'true')
      return true
    }
    return false
  }

  const logout = () => {
    setIsAuthenticated(false)
    localStorage.removeItem('fixly-admin-auth')
    showToast('Signed out successfully')
  }

  const showToast = (msg) => {
    setToastMessage(msg)
    setTimeout(() => {
      setToastMessage(null)
    }, 2800)
  }

  const updateRecordStatus = (moduleKey, rowId, newStatus, reason) => {
    setTables((prev) => {
      const module = prev[moduleKey]
      if (!module) return prev
      const newRows = module.rows.map((row) => {
        if (row[0] === rowId) {
          const updated = [...row]
          updated[module.st] = newStatus
          return updated
        }
        return row
      })
      return {
        ...prev,
        [moduleKey]: {
          ...module,
          rows: newRows
        }
      }
    })

    const newLog = {
      t: new Date().toISOString().slice(0, 16).replace('T', ' '),
      a: 'Update status',
      m: tables[moduleKey]?.t || moduleKey,
      rec: rowId,
      why: reason || 'Admin status change',
      res: `Status → ${newStatus}`
    }
    setLogs((prev) => [newLog, ...prev])
    showToast(`Updated ${rowId} to ${newStatus}`)
  }

  const addRecord = (moduleKey, newRow, reason) => {
    setTables((prev) => {
      const module = prev[moduleKey]
      if (!module) return prev
      return {
        ...prev,
        [moduleKey]: {
          ...module,
          rows: [newRow, ...module.rows]
        }
      }
    })

    const newLog = {
      t: new Date().toISOString().slice(0, 16).replace('T', ' '),
      a: 'Add record',
      m: tables[moduleKey]?.t || moduleKey,
      rec: newRow[0],
      why: reason || 'Created via admin console',
      res: 'Created'
    }
    setLogs((prev) => [newLog, ...prev])
    showToast(`Added new record: ${newRow[0]}`)
  }

  const addInternalNote = (moduleKey, rowId, noteText) => {
    const key = `${moduleKey}:${rowId}`
    const noteObj = {
      x: noteText,
      t: new Date().toISOString().slice(0, 16).replace('T', ' ')
    }
    setInternalNotes((prev) => ({
      ...prev,
      [key]: [...(prev[key] || []), noteObj]
    }))

    const newLog = {
      t: new Date().toISOString().slice(0, 16).replace('T', ' '),
      a: 'Add internal note',
      m: tables[moduleKey]?.t || moduleKey,
      rec: rowId,
      why: noteText,
      res: 'Note added'
    }
    setLogs((prev) => [newLog, ...prev])
    showToast('Internal note saved')
  }

  return (
    <AdminContext.Provider
      value={{
        theme,
        toggleTheme,
        setTheme: setThemeState,
        isAuthenticated,
        login,
        logout,
        sidebarCollapsed,
        setSidebarCollapsed,
        tables,
        updateRecordStatus,
        addRecord,
        logs,
        internalNotes,
        addInternalNote,
        activeDrawer,
        openDrawer: (moduleKey, row) => setActiveDrawer({ moduleKey, row }),
        closeDrawer: () => setActiveDrawer(null),
        modalConfig,
        openModal: setModalConfig,
        closeModal: () => setModalConfig(null),
        toastMessage,
        showToast
      }}
    >
      {children}
    </AdminContext.Provider>
  )
}

export function useAdmin() {
  const context = useContext(AdminContext)
  if (!context) {
    throw new Error('useAdmin must be used within an AdminProvider')
  }
  return context
}
