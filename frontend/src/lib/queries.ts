// React Query hooks for server state.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchRegistry, type CanvasSummary } from "./api";
import { useEffect } from "react";
import { onServerEvent } from "./sse";

export function useRegistry() {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["registry"],
    queryFn: fetchRegistry,
    select: (r): CanvasSummary[] =>
      [...r.canvases].sort((a, b) => a.order - b.order),
    staleTime: Infinity, // SSE handles normal updates; the interval heals missed events
    refetchInterval: 30_000,
    refetchIntervalInBackground: true,
  });

  // Design and board events also change the summaries used by the list cards.
  useEffect(() => onServerEvent((e) => {
    if (e.type === "resync" || e.type === "registry" || e.type === "design" || e.type === "board") {
      void queryClient.invalidateQueries({ queryKey: ["registry"] });
    }
  }), [queryClient]);

  return q;
}

export function useInvalidate() {
  const qc = useQueryClient();
  return {
    registry: () => qc.invalidateQueries({ queryKey: ["registry"] }),
  };
}
