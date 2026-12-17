import { createPagesFunctionHandler } from "@react-router/cloudflare";
import { handleWithEdgeCache } from "../app/lib/cache/worker-edge-cache";

// @ts-ignore - build output not yet typed
import * as build from "../build/server";

const reactRouterHandler = createPagesFunctionHandler({ build });
type PagesHandlerContext = Parameters<typeof reactRouterHandler>[0];

export const onRequest = (context: PagesHandlerContext) =>
  handleWithEdgeCache(
    context.request as unknown as Request,
    (promise) => context.waitUntil(promise),
    () => reactRouterHandler(context),
  );
