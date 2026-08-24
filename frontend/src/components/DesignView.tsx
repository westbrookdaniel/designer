import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { EngineSnapshot } from "../engine";
import { DesignEngine } from "../engine";

export default function DesignView({
  designId,
  onEngine,
  onSnapshot,
}: {
  designId: string;
  onEngine: (engine: DesignEngine | null) => void;
  onSnapshot: (snapshot: EngineSnapshot) => void;
}) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const engine = new DesignEngine(viewport, {
      designId,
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
  }, [designId, onEngine, onSnapshot, queryClient]);

  return <div ref={viewportRef} className="designer-viewport" />;
}
