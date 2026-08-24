import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { EngineSnapshot } from "../engine";
import { CanvasEngine } from "../engine";

export default function CanvasView({
  canvasId,
  onEngine,
  onSnapshot,
}: {
  canvasId: string;
  onEngine: (engine: CanvasEngine | null) => void;
  onSnapshot: (snapshot: EngineSnapshot) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const engine = new CanvasEngine(viewport, {
      canvasId,
      onSnapshot,
      onPersisted: () => {
        void queryClient.invalidateQueries({ queryKey: ["registry"] });
      },
    });
    onEngine(engine);
    void engine.load();
    return () => {
      engine.destroy();
      onEngine(null);
    };
  }, [canvasId, onEngine, onSnapshot, queryClient]);

  return <div ref={viewportRef} className="designer-viewport" />;
}
