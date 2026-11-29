import { lazy, Suspense, useEffect, useState } from "react";
import type { Resume } from "../shared/schema";
import { api, ApiError } from "./api";
import LockScreen from "./components/LockScreen";
import ResumeView from "./components/ResumeView";
// 管理后台按需加载：访客不会下载后台代码
const AdminApp = lazy(() => import("./admin/AdminApp"));

type State =
  | { kind: "loading" }
  | { kind: "locked" }
  | { kind: "ready"; resume: Resume; version: { ref: string; date: string }; preview?: boolean }
  | { kind: "error"; message: string };

export default function App() {
  if (location.pathname.startsWith("/admin"))
    return (
      <Suspense fallback={<div className="min-h-screen grid place-items-center font-mono text-dim"><span className="caret">loading</span></div>}>
        <AdminApp />
      </Suspense>
    );
  return <VisitorApp />;
}

function VisitorApp() {
  const [state, setState] = useState<State>({ kind: "loading" });

  const load = () =>
    api<{ resume: Resume; version: { ref: string; date: string }; preview?: boolean }>(`/api/resume${location.search.includes("ref=") ? location.search : ""}`)
      .then((d) => setState({ kind: "ready", ...d }))
      .catch((e) =>
        e instanceof ApiError && e.status === 401
          ? setState({ kind: "locked" })
          : setState({ kind: "error", message: String(e.message ?? e) }),
      );

  useEffect(() => { load(); }, []);

  if (state.kind === "loading")
    return <div className="min-h-screen grid place-items-center font-mono text-dim"><span className="caret">loading</span></div>;
  if (state.kind === "locked") return <LockScreen onUnlocked={load} />;
  if (state.kind === "error")
    return <div className="min-h-screen grid place-items-center font-mono text-pink">error: {state.message}</div>;
  return <ResumeView resume={state.resume} version={state.version} preview={state.preview} />;
}
