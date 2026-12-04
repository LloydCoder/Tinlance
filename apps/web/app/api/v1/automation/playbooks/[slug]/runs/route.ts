import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { requireWorkspacePermission } from "@/lib/workspace/authorization";
import { startAutomation } from "@/lib/automation/engine";
import { getRequestId } from "@/lib/security/request-id";

export async function POST(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const principal = await requireWorkspacePermission("assessment:execute");
  if (!principal) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { slug } = await params;
  const requestId = getRequestId(request);
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(contentLength) && contentLength > 16_384) return NextResponse.json({ error: "payload_too_large", requestId }, { status: 413, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  const bodyText = await request.text();
  if (new TextEncoder().encode(bodyText).byteLength > 16_384) return NextResponse.json({ error: "payload_too_large", requestId }, { status: 413, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  let raw: unknown;
  try { raw = JSON.parse(bodyText); } catch { return NextResponse.json({ error: "invalid_json", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } }); }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return NextResponse.json({ error: "invalid_request", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  const body = raw as Record<string, unknown>;
  const allowed = new Set(["projectId", "assessmentId", "scope", "context", "parameters"]);
  if (Object.keys(body).some(key => !allowed.has(key))) return NextResponse.json({ error: "unknown_request_field", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  if (typeof body.projectId !== "string" || !body.projectId.trim() || body.projectId.length > 255) return NextResponse.json({ error: "projectId is required", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  if (typeof body.assessmentId !== "string" || !body.assessmentId.trim() || body.assessmentId.length > 255) return NextResponse.json({ error: "assessmentId is required", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
  if ((body.scope !== undefined && !isRecord(body.scope)) || (body.context !== undefined && !isRecord(body.context)) || (body.parameters !== undefined && !isRecord(body.parameters))) {
    return NextResponse.json({ error: "scope_context_and_parameters_must_be_objects", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  }
  const idempotencyKey = request.headers.get("Idempotency-Key")?.trim();
  if (!idempotencyKey || idempotencyKey.length < 16 || idempotencyKey.length > 255) return NextResponse.json({ error: "Idempotency-Key must contain 16-255 characters", requestId }, { status: 400, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  try {
    const run = await startAutomation({
      organizationId: principal.organizationId,
      projectId: body.projectId,
      assessmentId: body.assessmentId,
      playbookSlug: slug,
      actorUserId: principal.userId,
      triggerType: "MANUAL",
      idempotencyKey,
      requestId,
      input: { scope: body.scope ?? {}, context: body.context ?? {}, parameters: body.parameters ?? {} },
    });
    return NextResponse.json({ run }, { status: 202, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to start workflow";
    const status = ["workflow_already_active_for_project", "idempotency_key_reused"].includes(message) ? 409 : 400;
    return NextResponse.json({ error: message, requestId }, { status, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  }
}
