import { useEffect, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { PageHeader } from "@/components/page-header";
import { MessagesTable } from "@/components/messages-table";
import { useMappings, useMessages } from "@/lib/api";

export function MessagesBrowser({ mappingId, showMapping = true }: { mappingId?: string; showMapping?: boolean }) {
  const { data: maps } = useMappings();
  const [mapping, setMapping] = useState("all");
  const [status, setStatus] = useState("all");
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [cursors, setCursors] = useState<(number | undefined)[]>([undefined]);
  useEffect(() => { const t = setTimeout(() => setDebounced(search), 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => setCursors([undefined]), [mapping, status, debounced]);

  const filters = { mapping: mappingId ?? (mapping === "all" ? undefined : mapping), status: status === "all" ? undefined : status, search: debounced || undefined };
  const { data, isFetching } = useMessages(filters, cursors[cursors.length - 1]);

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <InputGroup className="sm:max-w-xs">
            <InputGroupAddon><Search /></InputGroupAddon>
            <InputGroupInput placeholder="Search payload or subject…" value={search} onChange={(e) => setSearch(e.target.value)} />
          </InputGroup>
          {!mappingId && (
            <Select value={mapping} onValueChange={setMapping}>
              <SelectTrigger className="sm:w-48"><SelectValue placeholder="All mappings" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All mappings</SelectItem>
                {maps?.mappings.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger className="sm:w-40"><SelectValue placeholder="Any status" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="sent">Sent</SelectItem>
              <SelectItem value="failed">Failed</SelectItem>
              <SelectItem value="filtered">Filtered</SelectItem>
              <SelectItem value="honeypot">Honeypot</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <MessagesTable messages={data?.messages ?? []} showMapping={showMapping && !mappingId} loading={isFetching} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" disabled={cursors.length <= 1} onClick={() => setCursors((c) => c.slice(0, -1))}>Newer</Button>
          <Button variant="outline" size="sm" disabled={!data?.next_before} onClick={() => setCursors((c) => [...c, data!.next_before!])}>Older</Button>
        </div>
      </CardContent>
    </Card>
  );
}

export default function Messages() {
  return (
    <>
      <PageHeader title="Messages" description="Every submission that reached a mapping — delivered, failed, filtered or caught by a honeypot." />
      <MessagesBrowser />
    </>
  );
}
