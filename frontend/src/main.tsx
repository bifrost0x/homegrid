import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/dm-sans";
import "./styles.css";
import "./themes.css";
import "./layouts.css";
import "./settings.css";
import "./service-detection.css";
import { App } from "./App";
import { UpdateBoundary } from "./components";
import { applyCachedAppearance } from "./dashboard/useAppearance";

applyCachedAppearance();
const client = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
});
createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={client}>
      <UpdateBoundary>
        <App />
      </UpdateBoundary>
    </QueryClientProvider>
  </React.StrictMode>,
);
