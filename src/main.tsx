import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import "../reset.css";
import "./index.css";
import { ThemeProvider } from "./contexts/LightThemeContext/index.tsx";
import { ToastProvider } from "./contexts/ToastContext/index.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
    </ThemeProvider>
  </StrictMode>
);
