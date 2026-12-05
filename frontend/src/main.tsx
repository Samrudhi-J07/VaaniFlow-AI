import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { initInteractiveHoverTracking } from "./utils/interactiveHover";
import "./index.css";

initInteractiveHoverTracking();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
