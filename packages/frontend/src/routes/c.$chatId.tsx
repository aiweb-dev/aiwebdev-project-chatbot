import { apiFetch } from "@/lib/auth";
import { LOGO_PROVIDER, MODEL_GROUPS, useModels, type Effort, type ModelInfo } from "@/lib/models";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "@/components/ui/hover-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { createFileRoute } from "@tanstack/react-router";
import { useChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithApprovalResponses,
  type UIMessage,
} from "ai";
import {
  Conversation,
  ConversationContent,
  ConversationDownload,
  ConversationEmptyState,
  ConversationScrollButton,
} from "@/components/ai-elements/conversation";
import {
  Message,
  MessageContent,
  MessageResponse,
} from "@/components/ai-elements/message";
import {
  Reasoning,
  ReasoningContent,
  ReasoningTrigger,
} from "@/components/ai-elements/reasoning";
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputProvider,
  PromptInputSelect,
  PromptInputSelectContent,
  PromptInputSelectItem,
  PromptInputSelectTrigger,
  PromptInputSelectValue,
  PromptInputSubmit,
  PromptInputTextarea,
  PromptInputTools,
} from "@/components/ai-elements/prompt-input";
import {
  ModelSelector,
  ModelSelectorContent,
  ModelSelectorGroup,
  ModelSelectorItem,
  ModelSelectorList,
  ModelSelectorLogo,
  ModelSelectorName,
  ModelSelectorTrigger,
} from "@/components/ai-elements/model-selector";
import type { ToolPart } from "@/components/ai-elements/tool";
import { MessageScrollerItem } from "@/components/ui/message-scroller";
import {
  Sandbox,
  SandboxContent,
  SandboxHeader,
  SandboxTabs,
} from "@/components/ai-elements/sandbox";
import { BoxIcon, MessageSquareIcon, SquareIcon } from "lucide-react";
import { TraceIcon, TraceLine, TraceTitle } from "@/components/ui/trace";
import { afterStop, STOPPED_TOOL_ERROR } from "@/lib/stop";
import { useEffect, useMemo, useRef, useState } from "react";
import { Confirmation } from "@/components/ai-elements/confirmation";
import { BugReportCard } from "@/components/ai-elements/bug-report-card";
import { ConnectCard } from "@/components/ai-elements/connect-card";
import { Suggestions } from "@/components/ai-elements/suggestions";
import { ProgressRow } from "@/components/ai-elements/progress-row";
import { deriveProgress } from "@/lib/progress";
import { sumUsage, useChatSession, type MessageUsage } from "@/lib/chat-session";
import {
  Tool as ToolDisplay,
  ToolContent,
  ToolHeader,
  ToolInput,
  ToolOutput,
} from "@/components/ai-elements/tool";

function ToolInvocation({ part }: { part: ToolPart }) {
  const [open, setOpen] = useState(false);
  // A call closed by Stop stays collapsed: there's no result to show.
  const stopped = part.state === "output-error" && part.errorText === STOPPED_TOOL_ERROR;
  useEffect(() => {
    if (part.state === "output-available" || (part.state === "output-error" && !stopped)) {
      setOpen(true);
    }
  }, [part.state, stopped]);

  return (
    <ToolDisplay open={open} onOpenChange={setOpen}>
      {part.type === "dynamic-tool" ? (
        <ToolHeader type={part.type} state={part.state} toolName={part.toolName} stopped={stopped} />
      ) : (
        <ToolHeader type={part.type} state={part.state} stopped={stopped} />
      )}
      <ToolContent>
        <ToolInput input={part.input} />
        <ToolOutput
          output={part.state === "output-available" ? part.output : undefined}
          errorText={part.state === "output-error" ? part.errorText : undefined}
        />
      </ToolContent>
    </ToolDisplay>
  );
}

/** Sent by the backend after each answer (packages/backend/src/structured/followups.ts). */
type Followups = { suggestions: string[]; title?: string };
/** Sent when an MCP server pauses a tool call to ask the user (backend mcp/types.ts). */
type McpElicitation = { toolCallId: string; server: string; message: string };
/** Assistant message metadata: what the answer used (backend routes/chat.ts). */
type ChatMetadata = { usage?: MessageUsage };
type ChatMessage = UIMessage<ChatMetadata, { followups: Followups; "mcp-elicitation": McpElicitation }>;

function followupsOf(message: ChatMessage): Followups | undefined {
  for (const part of message.parts) {
    if (part.type === "data-followups") return part.data;
  }
  return undefined;
}

function elicitationFor(message: ChatMessage, toolCallId: string): McpElicitation | undefined {
  for (const part of message.parts) {
    if (part.type === "data-mcp-elicitation" && part.data.toolCallId === toolCallId) return part.data;
  }
  return undefined;
}

/** The backend answers refusals (e.g. the token budget) with `{ error }`; useChat passes the body on as the message. */
function errorText(error: Error): string {
  try {
    const { error: message } = JSON.parse(error.message) as { error?: string };
    if (message === "no_models") return "No models are set up yet. Connect your AI Gateway in your AI settings.";
    if (message) return message;
  } catch {
    // not JSON: a network or stream error
  }
  return "Something went wrong. Try again.";
}

const isAwaitingApproval = (message: ChatMessage | undefined) =>
  message?.parts.some((part) => "state" in part && part.state === "approval-requested") ?? false;

/** Answered (approved or declined) but not yet run: the request that runs it failed, e.g. on a model without tools. */
const hasAnsweredApproval = (message: ChatMessage | undefined) =>
  message?.role === "assistant" &&
  message.parts.some((part) => "state" in part && part.state === "approval-responded");

export const Route = createFileRoute("/c/$chatId")({
  // A chat that was never answered isn't saved yet: open it empty.
  loader: async ({ params }): Promise<{ messages: ChatMessage[] }> => {
    const res = await apiFetch(`/api/chats/${encodeURIComponent(params.chatId)}`);
    if (res.status === 404) return { messages: [] };
    if (!res.ok) throw new Error(`Couldn't load the conversation (HTTP ${res.status})`);
    return res.json();
  },
  // Never reopen a chat from cached data: useChat only reads its initial
  // messages once, and the next save would drop any newer ones.
  gcTime: 0,
  component: ChatRoute,
});

function ProviderLogo({ model }: { model: ModelInfo }) {
  const logo = LOGO_PROVIDER[model.provider as keyof typeof LOGO_PROVIDER];
  return logo ? <ModelSelectorLogo provider={logo} /> : <BoxIcon className="size-3.5" aria-hidden />;
}

/** Size, quantization and capabilities of a local model, on hover. */
function OllamaDetails({ model }: { model: ModelInfo }) {
  return (
    <HoverCard openDelay={150}>
      <HoverCardTrigger asChild>
        <span className="ml-auto text-xs text-muted-foreground">{model.details?.parameterSize ?? "local"}</span>
      </HoverCardTrigger>
      <HoverCardContent side="right" className="space-y-2 text-sm">
        <p className="font-medium">{model.name}</p>
        <p className="text-muted-foreground">
          {[model.details?.parameterSize, model.details?.quantization].filter(Boolean).join(" · ") || "Details unavailable"}
        </p>
        <div className="flex flex-wrap gap-1">
          <Badge variant={model.supportsTools ? "default" : "secondary"}>{model.supportsTools ? "Tools" : "No tools"}</Badge>
          {model.efforts.length > 0 && <Badge variant="outline">Thinking</Badge>}
        </div>
      </HoverCardContent>
    </HoverCard>
  );
}

/** What the picker shows for an id typed in by hand (the backend treats it like an uncatalogued saved model). */
function customModelInfo(id: string): ModelInfo {
  const provider = id.startsWith("openai/") ? "openai" : id.startsWith("anthropic/") ? "anthropic" : id.startsWith("@cf/") ? "workers-ai" : "gateway";
  return { id, name: id, provider, source: "gateway", supportsTools: true, efforts: [], defaultEffort: null, details: null };
}

const MODEL_ID = /^[A-Za-z0-9._:/@-]{1,100}$/;

function ChatRoute() {
  const { chatId } = Route.useParams();
  const { messages } = Route.useLoaderData();
  // useChat doesn't reset when its id changes, so each chat gets a fresh page.
  return <ChatPage key={chatId} id={chatId} initialMessages={messages} />;
}

function ChatPage({ id, initialMessages }: { id: string; initialMessages: ChatMessage[] }) {
  const modelsState = useModels();
  const available = modelsState.status === "ready" ? modelsState.data : null;
  const [pickedModel, setPickedModel] = useState<string | null>(null);
  const [pickedEfforts, setPickedEfforts] = useState<Record<string, Effort>>({});
  // A model id the user typed in: the backend sends it through their gateway as is.
  const [customId, setCustomId] = useState<string | null>(null);
  const [customOpen, setCustomOpen] = useState(false);
  const [customDraft, setCustomDraft] = useState("");
  // The dialog opens once the menu has finished closing; opening both at once
  // makes them fight over focus and the page's scroll lock.
  const openCustomAfterMenu = useRef(false);
  const customModel: ModelInfo | null = customId ? customModelInfo(customId) : null;
  const selectedModel: ModelInfo | undefined =
    available?.models.find((m) => m.id === (pickedModel ?? available.defaultModel)) ??
    (customModel && customModel.id === pickedModel ? customModel : undefined) ??
    available?.models[0];
  const model = selectedModel?.id;
  // A model without effort control sends none; otherwise the user's pick, else its default.
  const picked = selectedModel && pickedEfforts[selectedModel.id];
  const effort = selectedModel?.efforts.length
    ? ((picked && selectedModel.efforts.includes(picked) ? picked : undefined) ?? selectedModel.defaultEffort ?? undefined)
    : undefined;
  // Model and effort ride on the transport, not on each sendMessage call, so
  // the automatic resend after a confirmation uses the same ones.
  const modelRef = useRef(model);
  modelRef.current = model;
  const effortRef = useRef(effort);
  effortRef.current = effort;
  const [transport] = useState(
    () =>
      // Same-origin request: the Clerk session cookie goes along automatically.
      new DefaultChatTransport<ChatMessage>({
        api: "/api/chat",
        fetch: apiFetch,
        body: () => ({ model: modelRef.current, effort: effortRef.current }),
      })
  );
  const { messages, sendMessage, setMessages, stop, status, error, addToolApprovalResponse } = useChat<ChatMessage>({
    // The id rides along as `id` in the request body; the backend saves the chat under it.
    id,
    messages: initialMessages,
    transport,
    // After the user answers a confirmation card, continue the same answer.
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithApprovalResponses,
  });
  const { setTitle, setUsage, refreshChats } = useChatSession();

  // Replies the user stopped on this page; each gets a "Stopped" marker.
  const [stoppedIds, setStoppedIds] = useState<ReadonlySet<string>>(() => new Set());
  // Stop ends the request, which aborts generation on the server too. The page
  // then matches what the server saves: a reply that showed nothing is
  // dropped, and a cut-off tool call is closed as stopped (design D4).
  const handleStop = async () => {
    await stop();
    let stoppedId: string | undefined;
    setMessages((current) => {
      const result = afterStop(current);
      stoppedId = result.stoppedId;
      return result.messages;
    });
    if (stoppedId) setStoppedIds((prev) => new Set(prev).add(stoppedId!));
  };

  const send = (text: string) => {
    sendMessage({ text });
  };
  const handleSubmit = (message: { text: string }) => {
    if (selectedModel) send(message.text);
  };

  // The title only arrives with the first answer; later answers never replace it.
  const title = useMemo(() => {
    for (const message of messages) {
      const t = followupsOf(message)?.title;
      if (t) return t;
    }
    return null;
  }, [messages]);
  useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [title, setTitle]);

  // The header's cost meter: every answer's usage so far.
  const usage = useMemo(
    () => sumUsage(messages.flatMap((m) => (m.role === "assistant" && m.metadata?.usage ? [m.metadata.usage] : []))),
    [messages]
  );
  useEffect(() => {
    setUsage(usage);
    return () => setUsage(null);
  }, [usage, setUsage]);

  // Each finished answer saved the chat (and maybe titled it): refresh the sidebar.
  const answered = useRef(false);
  useEffect(() => {
    if (status === "streaming") answered.current = true;
    if (status === "ready" && answered.current) {
      answered.current = false;
      refreshChats();
    }
  }, [status, refreshChats]);

  // Chips belong to the latest answer only, and hide while a reply is in flight.
  const last = messages.at(-1);
  const suggestions =
    status === "ready" && last?.role === "assistant" && !isAwaitingApproval(last) && !stoppedIds.has(last.id)
      ? followupsOf(last)?.suggestions
      : undefined;

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <Conversation className="flex-1 min-h-0">
        {/* pr-16 keeps user bubbles clear of the floating download button */}
        <ConversationContent className="pr-16">
          {messages.length === 0 && available && available.models.length === 0 ? (
            <ConversationEmptyState
              className="flex-1"
              title="Connect your AI Gateway"
              description="Team Assistant runs on your own Cloudflare AI Gateway. Save it in your AI settings on the course website, then reload this page."
              icon={<MessageSquareIcon className="size-8" />}
            >
              {available.setupUrl && (
                <a className="text-sm underline underline-offset-4" href={available.setupUrl} target="_blank" rel="noreferrer">
                  Open AI settings
                </a>
              )}
            </ConversationEmptyState>
          ) : messages.length === 0 ? (
            <ConversationEmptyState
              className="flex-1"
              title="What can I help you with?"
              description="Your team's assistant: search docs, read and file issues, run code, and draft bug reports."
              icon={<MessageSquareIcon className="size-8" />}
            />
          ) : (
            messages.map((message) => (
              <MessageScrollerItem
                key={message.id}
                messageId={message.id}
                scrollAnchor={message.role === "user"}
              >
                <Message from={message.role}>
                  <MessageContent>
                    {message.parts.map((part, i) => {
                      if (part.type === "reasoning") {
                        return (
                          <Reasoning
                            key={i}
                            isStreaming={part.state === "streaming"}
                            isEmpty={part.text.length === 0}
                          >
                            <ReasoningTrigger />
                            <ReasoningContent>{part.text}</ReasoningContent>
                          </Reasoning>
                        );
                      }
                      if (part.type === "text") {
                        return (
                          <MessageResponse key={i}>{part.text}</MessageResponse>
                        );
                      }
                      if (part.type === "tool-executeCode") {
                        const input = (part.input ?? {}) as {
                          code?: string;
                          language?: string;
                        };
                        const output = part.state === "output-available"
                          ? (part.output as {
                              stdout?: string;
                              stderr?: string;
                            })
                          : undefined;
                        return (
                          <Sandbox key={i}>
                            <SandboxHeader
                              title={input.language === "python" ? "Python" : "JavaScript"}
                              state={part.state as "input-streaming" | "input-available" | "output-available" | "output-error"}
                            />
                            <SandboxContent>
                              <SandboxTabs
                                code={input.code ?? ""}
                                language={input.language ?? "javascript"}
                                output={output?.stdout}
                                stderr={output?.stderr}
                                isComplete={
                                  part.state === "output-available" ||
                                  part.state === "output-error"
                                }
                              />
                            </SandboxContent>
                          </Sandbox>
                        );
                      }
                      if (part.type === "tool-fileBugReport" && part.state === "output-available") {
                        const { instanceId } = part.output as { instanceId: string };
                        return <BugReportCard key={i} instanceId={instanceId} />;
                      }
                      if (part.type === "tool-connectIssueTracker") {
                        return <ConnectCard key={i} part={part as ToolPart} onAnswer={addToolApprovalResponse} />;
                      }
                      if (part.type.startsWith("tool-") || part.type === "dynamic-tool") {
                        const toolPart = part as ToolPart;
                        const elicitation = elicitationFor(message, toolPart.toolCallId);
                        if (elicitation && "approval" in toolPart && toolPart.approval) {
                          const { approval } = toolPart;
                          return (
                            <div key={i}>
                              <Confirmation
                                server={elicitation.server}
                                message={elicitation.message}
                                state={
                                  approval.approved === undefined
                                    ? "pending"
                                    : approval.approved
                                      ? "approved"
                                      : "cancelled"
                                }
                                onApprove={() => addToolApprovalResponse({ id: approval.id, approved: true })}
                                onCancel={() =>
                                  addToolApprovalResponse({
                                    id: approval.id,
                                    approved: false,
                                    reason: "The user cancelled this action.",
                                  })
                                }
                              />
                              {toolPart.state !== "approval-requested" && (
                                <ToolInvocation part={toolPart} />
                              )}
                            </div>
                          );
                        }
                        return <ToolInvocation key={i} part={toolPart} />;
                      }
                      return null;
                    })}
                  </MessageContent>
                </Message>
                {stoppedIds.has(message.id) && (
                  <TraceLine className="mt-2">
                    <TraceIcon>
                      <SquareIcon />
                    </TraceIcon>
                    <TraceTitle>Stopped</TraceTitle>
                  </TraceLine>
                )}
                {message === last && suggestions && (
                  <Suggestions className="mt-2" suggestions={suggestions} onSuggestionClick={send} />
                )}
              </MessageScrollerItem>
            ))
          )}
          <ProgressRow progress={deriveProgress(status, last)} />
          {error && (
            <p role="alert" className="mx-auto max-w-xl rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive">
              {errorText(error)}
              {status !== "streaming" && status !== "submitted" && hasAnsweredApproval(last) && (
                // With no message, sendMessage resends the answered step.
                <Button variant="outline" size="sm" className="ml-2" onClick={() => sendMessage()}>
                  Continue
                </Button>
              )}
            </p>
          )}
        </ConversationContent>
        <ConversationScrollButton />
        {messages.length > 0 && (
          <ConversationDownload messages={messages} />
        )}
      </Conversation>

      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const id = customDraft.trim();
              if (!MODEL_ID.test(id)) return;
              setCustomId(id);
              setPickedModel(id);
              setCustomOpen(false);
            }}
          >
            <DialogHeader>
              <DialogTitle>Use another model</DialogTitle>
              <DialogDescription>
                Any model your AI Gateway can reach, for example <code>@cf/meta/llama-3.3-70b-instruct-fp8-fast</code> (Workers AI),{" "}
                <code>openai/…</code> or <code>anthropic/…</code>. Your gateway answers if the id doesn't exist.
              </DialogDescription>
            </DialogHeader>
            <Input
              autoFocus
              value={customDraft}
              onChange={(event) => setCustomDraft(event.target.value)}
              placeholder="@cf/meta/llama-3.3-70b-instruct-fp8-fast"
              aria-label="Model id"
              className="my-4"
            />
            <DialogFooter>
              <Button type="submit" disabled={!MODEL_ID.test(customDraft.trim())}>
                Use this model
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <PromptInputProvider>
        <PromptInput onSubmit={handleSubmit} className="border-t p-4">
          <PromptInputBody>
            <PromptInputTextarea placeholder="Type a message..." />
          </PromptInputBody>
          <PromptInputFooter>
            <PromptInputTools>
              {available && selectedModel && (
                <ModelSelector>
                  <ModelSelectorTrigger>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <ProviderLogo model={selectedModel} />
                      <span>{selectedModel.name}</span>
                    </button>
                  </ModelSelectorTrigger>
                  <ModelSelectorContent
                    onCloseAutoFocus={(event) => {
                      if (!openCustomAfterMenu.current) return;
                      openCustomAfterMenu.current = false;
                      event.preventDefault(); // the dialog takes focus, not the trigger
                      setCustomDraft(customId ?? "");
                      setCustomOpen(true);
                    }}
                  >
                    {MODEL_GROUPS.map(({ provider, heading }) => {
                      const group = available.models.filter((m) => m.provider === provider);
                      return group.length === 0 ? null : (
                        <ModelSelectorGroup key={provider} heading={heading}>
                          <ModelSelectorList value={selectedModel.id} onValueChange={setPickedModel}>
                            {group.map((m) => (
                              <ModelSelectorItem key={m.id} value={m.id}>
                                <ProviderLogo model={m} />
                                <ModelSelectorName>{m.name}</ModelSelectorName>
                                {m.source === "ollama" && <OllamaDetails model={m} />}
                              </ModelSelectorItem>
                            ))}
                          </ModelSelectorList>
                        </ModelSelectorGroup>
                      );
                    })}
                    {available.gatewayConnected && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          onSelect={() => {
                            openCustomAfterMenu.current = true;
                          }}
                        >
                          Other model…
                        </DropdownMenuItem>
                      </>
                    )}
                  </ModelSelectorContent>
                </ModelSelector>
              )}
              {selectedModel && selectedModel.efforts.length > 0 && effort && (
                <PromptInputSelect
                  value={effort}
                  onValueChange={(value) => {
                    // Radix reports "" when the options change under it (a model switch); that isn't a choice.
                    if (value) setPickedEfforts((prev) => ({ ...prev, [selectedModel.id]: value as Effort }));
                  }}
                >
                  <PromptInputSelectTrigger aria-label="Reasoning effort" className="h-8 w-auto gap-1 text-sm">
                    <PromptInputSelectValue />
                  </PromptInputSelectTrigger>
                  <PromptInputSelectContent>
                    {selectedModel.efforts.map((level) => (
                      <PromptInputSelectItem key={level} value={level}>
                        {level === "off" ? "Thinking off" : `${level[0].toUpperCase()}${level.slice(1)} effort`}
                      </PromptInputSelectItem>
                    ))}
                  </PromptInputSelectContent>
                </PromptInputSelect>
              )}
            </PromptInputTools>
            <PromptInputSubmit status={status} onStop={handleStop} disabled={!selectedModel} />
          </PromptInputFooter>
        </PromptInput>
      </PromptInputProvider>
    </div>
  );
}
