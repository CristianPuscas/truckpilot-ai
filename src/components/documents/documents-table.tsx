"use client";

import { FileText, MoreHorizontal, RefreshCw, Search, SearchX } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DOCUMENT_TYPE_LABELS, DOCUMENT_TYPES, type DocumentType } from "@/lib/validation/documents";

import {
  DocumentExpiryCell,
  DocumentTitleCell,
  DocumentTypeLabel,
  LinkedEntities,
  ReviewStatusBadge,
  UploadedCell,
} from "./document-cells";
import { DocumentUploadDialog } from "./document-upload-dialog";
import type { DocumentPermissions, DocumentRow, DocumentsContext } from "./types";
import { useDocumentActions } from "./use-document-actions";

/**
 * Reusable documents list for one driver, load, truck or trailer (driver
 * Documents tab, load detail, equipment pages). Pass exactly one link prop.
 * Loads its rows from GET /documents/linked (documents RLS applies) and
 * refreshes itself after uploads, reviews, archives and deletes.
 *
 * `canUpload` / `canReview` / `canDelete` only hide controls; the server
 * actions and RLS enforce the permissions (§6.6).
 */
export type DocumentsTableProps = {
  driverId?: string;
  loadId?: string;
  truckId?: string;
  trailerId?: string;
  canUpload: boolean;
  canReview: boolean;
  canDelete: boolean;
  /** Preselected type in the upload dialog (e.g. "bol" on a load). */
  defaultUploadType?: DocumentType;
  /** Optional heading; defaults to "Documents". */
  title?: string;
};

type Payload = {
  rows: DocumentRow[];
  truncated: boolean;
  context: DocumentsContext;
  viewer: { userId: string; role: DocumentPermissions["role"] };
};

export function DocumentsTable({
  driverId,
  loadId,
  truckId,
  trailerId,
  canUpload,
  canReview,
  canDelete,
  defaultUploadType,
  title = "Documents",
}: DocumentsTableProps) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [type, setType] = useState<"all" | DocumentType>("all");

  const hide = driverId ? "driver" : loadId ? "load" : truckId ? "truck" : trailerId ? "trailer" : undefined;
  const qs = useMemo(() => {
    const p = new URLSearchParams();
    if (driverId) p.set("driverId", driverId);
    if (loadId) p.set("loadId", loadId);
    if (truckId) p.set("truckId", truckId);
    if (trailerId) p.set("trailerId", trailerId);
    if (showArchived) p.set("archived", "1");
    return p.toString();
  }, [driverId, loadId, truckId, trailerId, showArchived]);

  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => {
    setLoading(true);
    setReloadKey((k) => k + 1);
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(`/documents/linked?${qs}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `HTTP ${res.status}`);
        }
        return (await res.json()) as Payload;
      })
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : "Couldn't load documents");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [qs, reloadKey]);

  const context: DocumentsContext = data?.context ?? { timeZone: "America/Chicago", today: "1970-01-01", cdlAlertDays: 60, docAlertDays: 30 };
  const permissions: DocumentPermissions = {
    canUpload,
    canReview,
    canDelete,
    userId: data?.viewer.userId ?? "",
    role: data?.viewer.role ?? "dispatcher",
  };
  const actions = useDocumentActions({ permissions, context, onChanged: load });
  const { syncRows } = actions;
  useEffect(() => {
    if (data) syncRows(data.rows);
  }, [data, syncRows]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return (data?.rows ?? []).filter(
      (r) =>
        (type === "all" || r.documentType === type) &&
        (!term ||
          [r.title, r.fileName, r.driver?.name, r.load?.number, r.truck?.unit, r.trailer?.unit, r.notes]
            .filter(Boolean)
            .some((v) => v!.toLowerCase().includes(term))),
    );
  }, [data, query, type]);
  const filtered = Boolean(query.trim()) || type !== "all";

  const upload = canUpload ? (
    <DocumentUploadDialog
      driverId={driverId}
      loadId={loadId}
      truckId={truckId}
      trailerId={trailerId}
      defaultType={defaultUploadType}
      onUploaded={load}
    />
  ) : null;

  return (
    <section className="flex flex-col gap-3" data-testid="documents-table" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-1 text-sm font-semibold">
          {title}
          {data ? <span className="ml-1.5 font-normal text-muted-foreground tabular-nums">{data.rows.length}</span> : null}
        </h2>
        <InputGroup className="h-8 w-full bg-card sm:w-56">
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search documents…"
            aria-label="Search documents"
          />
        </InputGroup>
        <Select value={type} onValueChange={(v) => setType(v as typeof type)}>
          <SelectTrigger size="sm" className="h-8 w-44 bg-card" aria-label="Document type">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All types</SelectItem>
            {DOCUMENT_TYPES.map((t) => (
              <SelectItem key={t} value={t}>
                {DOCUMENT_TYPE_LABELS[t]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-2">
          <Switch id={`docs-archived-${hide}`} checked={showArchived} onCheckedChange={(v) => {
              setLoading(true);
              setShowArchived(v);
            }} />
          <Label htmlFor={`docs-archived-${hide}`} className="text-xs font-normal text-muted-foreground">
            Show archived
          </Label>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button variant="ghost" size="icon-sm" aria-label="Refresh documents" onClick={load} disabled={loading}>
            <RefreshCw className={loading ? "animate-spin" : undefined} aria-hidden />
          </Button>
          {upload}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border bg-card shadow-xs">
        {error && !data ? (
          <EmptyState
            icon={FileText}
            title="Couldn't load documents"
            description={error}
            action={
              <Button variant="outline" size="sm" onClick={load}>
                Try again
              </Button>
            }
          />
        ) : !data ? (
          <div className="flex flex-col gap-2 p-3" aria-busy aria-label="Loading documents">
            {Array.from({ length: 3 }, (_, i) => (
              <Skeleton key={i} className="h-10 w-full" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState
              icon={SearchX}
              title="No documents match"
              description="Try a different search or type."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setType("all");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={FileText}
              title={showArchived ? "No documents" : "No documents yet"}
              description={
                canUpload
                  ? "Upload PDFs or photos here; they stay private and Admin or Safety review them."
                  : "Documents uploaded for this record appear here."
              }
              action={upload}
            />
          )
        ) : (
          <div className="max-h-[32rem] overflow-auto scrollbar-thin">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-muted/80 backdrop-blur">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="h-9 text-xs">Document</TableHead>
                  <TableHead className="h-9 text-xs">Type</TableHead>
                  <TableHead className="hidden h-9 text-xs lg:table-cell">Also linked to</TableHead>
                  <TableHead className="hidden h-9 text-xs md:table-cell">Uploaded</TableHead>
                  <TableHead className="h-9 text-xs">Expires</TableHead>
                  <TableHead className="h-9 text-xs">Review</TableHead>
                  <TableHead className="h-9 w-10" aria-label="Actions" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((d) => (
                  <TableRow key={d.id} data-testid="documents-table-row">
                    <TableCell className="max-w-72 py-2.5">
                      <DocumentTitleCell doc={d} onOpen={actions.openPreview} />
                    </TableCell>
                    <TableCell className="py-2.5">
                      <DocumentTypeLabel type={d.documentType} />
                    </TableCell>
                    <TableCell className="hidden py-2.5 lg:table-cell">
                      <LinkedEntities doc={d} hide={hide} />
                    </TableCell>
                    <TableCell className="hidden py-2.5 md:table-cell">
                      <UploadedCell doc={d} ctx={context} />
                    </TableCell>
                    <TableCell className="py-2.5">
                      <DocumentExpiryCell doc={d} ctx={context} />
                    </TableCell>
                    <TableCell className="py-2.5">
                      <ReviewStatusBadge doc={d} />
                    </TableCell>
                    <TableCell className="py-1.5 text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${d.title}`}>
                            <MoreHorizontal />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-44">
                          {actions.menuItems(d)}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      {data?.truncated ? (
        <p className="text-xs text-muted-foreground">Showing the 200 most recent documents. Use Documents for the full list.</p>
      ) : null}
      {actions.dialogs}
    </section>
  );
}
