import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { requestJson } from "@/lib/api";
import { CastleError } from "@/lib/domain";

const statusSchema = z.object({
  accessRevision: z.number().int().optional(),
  viewerId: z.string(), unread: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(), latestId: z.string().nullable(),
});
type Status = z.infer<typeof statusSchema>;

export function useNotificationSync(enabled: boolean, open: boolean, current: Status) {
  const client = useQueryClient();
  const { refetch, isError } = useQuery({
    queryKey: ["notification-status", current.viewerId],
    enabled,
    initialData: current,
    refetchOnMount: false,
    refetchInterval: 30_000,
    // WorkspaceApp already refreshes the workspace on focus and reconnect.
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
    queryFn: async ({ signal }) => {
      const before = client.getQueryData(["workspace"]);
      const refresh = () => client.refetchQueries({ queryKey: ["workspace"], exact: true },
        { cancelRefetch: false, throwOnError: true });
      let next: Status;
      try {
        next = statusSchema.parse(await requestJson("/api/notifications/status"));
      } catch (error) {
        if (!signal.aborted && error instanceof CastleError && [401, 403].includes(error.status)) await refresh();
        throw error;
      }
      // Never apply an older response over a newer workspace or a pending write.
      if (!signal.aborted && !client.isMutating() && before === client.getQueryData(["workspace"]) &&
          (next.viewerId !== current.viewerId || next.accessRevision !== current.accessRevision || next.total !== current.total ||
           next.unread !== current.unread || next.latestId !== current.latestId)) {
        await refresh();
      }
      return next;
    },
  });

  useEffect(() => {
    if (enabled && open) void refetch({ cancelRefetch: false });
  }, [enabled, open, refetch]);
  return isError;
}
