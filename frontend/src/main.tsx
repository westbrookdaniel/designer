import { createRoot } from "react-dom/client";
import "@/globals.css";

function App() {
  return <div className="p-8">designer react — spike v2 — HMR works</div>;
}

createRoot(document.getElementById("root")!).render(<App />);
