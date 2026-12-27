import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AboutPage, ContactPage, PrivacyPage } from "./pages";
import "./theme.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, refetchOnWindowFocus: false },
  },
});

// توجيه بسيط بالمسار: اللعبة على / والصفحات الثابتة على مساراتها.
// Vercel بيحوّل كل المسارات لـ index.html (شوف vercel.json).
const path = window.location.pathname.replace(/\/+$/, "") || "/";
const page =
  path === "/privacy" ? <PrivacyPage />
  : path === "/contact" ? <ContactPage />
  : path === "/about" ? <AboutPage />
  : <App />;

const rootEl = document.getElementById("root");
if (!rootEl) throw new Error("missing root element");

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>{page}</QueryClientProvider>
  </StrictMode>,
);
