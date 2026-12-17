import type { Node } from "@alfresco/js-api";

export function target(node?: Partial<Node>): string | undefined {
  if (!node?.id || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(node.id) || node.isLocked) return undefined;
  if (node.isFolder && node.allowableOperations?.includes("create")) {
    return `/?alfrescoFolder=${node.id}`;
  }
  if (node.isFile && node.aspectNames?.includes("nr:managed") && node.allowableOperations?.includes("update")) {
    return `/alfresco/${node.id}`;
  }
  return undefined;
}
