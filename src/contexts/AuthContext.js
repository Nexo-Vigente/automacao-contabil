/**
 * 🔐 AUTH CONTEXT
 * Gerenciamento global de autenticação
 */

'use client';

import { createContext, useContext, useState, useEffect, useRef } from 'react';
import { persistAuthLocal } from '@/lib/localStorageEspaco';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  /* null no 1º render: servidor não tem localStorage. Ler a sessão aqui
     faz o HTML (“Entrar” / inicial) divergir do cliente já logado. */
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showLoginModal, setShowLoginModal] = useState(false);

  // Abre modal de login
  const openLoginModal = () => {
    setShowLoginModal(true);
  };

  // Carrega token do localStorage na inicialização
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const trocaAmbiente = params.get('fresh_login') === '1';
    if (trocaAmbiente) {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
      localStorage.removeItem('ci-operational-auth-token');
      params.delete('fresh_login');
      const query = params.toString();
      window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`);
      setShowLoginModal(true);
      setLoading(false);
      return;
    }
    const storedToken = localStorage.getItem('auth_token');
    const storedUser = localStorage.getItem('auth_user');

    if (storedToken && storedUser) {
      try {
        setToken(storedToken);
        setUser(JSON.parse(storedUser));
      } catch (error) {
        logout();
      }
    }

    setLoading(false);
  }, []);

  // Login com Google (recebe dados do backend)
  // Pode lançar err.code === 'STORAGE_QUOTA' se o navegador não gravar a sessão.
  const login = (jwtToken, userData) => {
    persistAuthLocal(jwtToken, userData);
    setToken(jwtToken);
    setUser(userData);
    setShowLoginModal(false);
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    try {
      localStorage.removeItem('auth_token');
      localStorage.removeItem('auth_user');
    } catch (_) { /* ignore */ }
  };

  // Quando o service detecta token expirado/inválido (401), limpa e faz logout
  const logoutRef = useRef(logout);
  logoutRef.current = logout;
  useEffect(() => {
    const handleAuthLogout = () => logoutRef.current();
    window.addEventListener('auth:logout', handleAuthLogout);
    return () => window.removeEventListener('auth:logout', handleAuthLogout);
  }, []);

  // Verifica se está autenticado
  const isAuthenticated = () => {
    return !!token && !!user;
  };

  // Fecha modal de login
  const closeLoginModal = () => {
    setShowLoginModal(false);
  };

  const value = {
    user,
    token,
    loading,
    showLoginModal,
    login,
    logout,
    isAuthenticated,
    openLoginModal,
    closeLoginModal,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth deve ser usado dentro de AuthProvider');
  }
  return context;
}
