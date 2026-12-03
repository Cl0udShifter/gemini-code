import { useEffect, useState } from "react";
import { checkAgyHealth, formatAgySummary, type AgyHealthStatus } from "./lib/ipc";

export function App() {
  const [health, setHealth] = useState<AgyHealthStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    checkAgyHealth()
      .then((res) => {
        if (active) setHealth(res);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="min-h-screen p-6 font-mono text-sm">
      <h1 className="text-base font-semibold text-zinc-100">Gemini Code</h1>
      <p className="mt-2 text-zinc-400">
        {error
          ? `IPC error: ${error}`
          : health
            ? formatAgySummary(health)
            : "Checking local agy binary..."}
      </p>
    </main>
  );
}
