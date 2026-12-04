import React from "react";
import ReactDOM from "react-dom/client";
import { XmasApp } from "./XmasApp.tsx";
import "./xmas.css";

// No analytics here: session replay would record everyone's gift lists.
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <XmasApp />
  </React.StrictMode>,
);
