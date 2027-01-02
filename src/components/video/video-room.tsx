import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Eye,
  EyeOff,
  Maximize,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  Phone,
  Settings,
  Users,
  Video,
  VideoOff,
  VolumeX,
  MonitorUp,
  Hand,
  Captions,
  CircleHelp,
  Presentation,
  X,
} from "lucide-react";
import { ResponsiveGallery } from "./responsive-gallery";
import { Badge } from "../ui/badge";
import { ChatPanel, type ChatMessage } from "./chat-panel";
import { DeviceSelector } from "./device-selector";
import { useAuth } from "../../context/auth-context";
import {
  attachTrack,
  createManagedCallObject,
  loadSavedDeviceSettings,
  releaseManagedCallObject,
  type SavedDeviceSettings,
  type DailyCallObject,
  type DailyParticipant,
} from "@/lib/daily/client";
import { planVideoSubscriptions, type VisibleTiles } from "@/lib/daily/video-subscriptions";
import { useWorkshopQuestions } from "@/hooks/use-workshop-questions";
import type { LiveTeaching } from "@/lib/retreats/educational-settings";
import { AskQuestionForm, AttendeeQuestionList, HostQuestionList } from "../workshop-questions";
import { LiveCaptions, type CaptionLine } from "./live-captions";
import { TeachingControls } from "./teaching-controls";

export type RoomMode = "small-group" | "retreat";

type VideoRoomProps = {
  sessionId?: string;
  roomTokenEndpoint: string;
  attendanceEndpoint?: string | null;
  chatEndpoint?: string | null;
  displayModeEndpoint?: string | null;
  moderationEndpoint?: string | null;
  mode: RoomMode;
  isInstructor: boolean;
  className: string;
  classTime: string;
  classDuration: string;
  registeredCount: number;
  initialMuted?: boolean;
  initialCameraOn?: boolean;
  initialCommunityMode?: boolean;
  initialRecording?: boolean;
  isRecorded?: boolean;
  chatEnabled?: boolean;
  peoplePerPage?: number | null;
  /** Set only for educational workshops. Without it the room has none of these features. */
  teaching?: LiveTeaching | null;
  teachingEndpoint?: string | null;
  questionsEndpoint?: string | null;
  onSetChatOpen?: (open: boolean) => Promise<void>;
  /** Fetches the workshop's saved settings again. */
  onStatusChanged?: () => Promise<void> | void;
  onLeave: (reason: "left" | "ended" | "removed") => void;
  onStartSession?: () => Promise<void> | void;
  onEndSession?: () => Promise<void> | void;
  onStartRecording?: (request?: RecordingRequest) => Promise<void> | void;
  onStopRecording?: () => Promise<void> | void;
  /** Educational workshops only: starts recording once a host is in the started room. */
  autoRecord?: boolean;
};

/** `automatic` marks the room's own attempts, which the server allows once per workshop. */
export type RecordingRequest = { automatic: true; lastAttempt: boolean };

type ParticipantTileModel = {
  id: string;
  userId: string;
  name: string;
  initials: string;
  isLocal: boolean;
  isInstructor: boolean;
  isMuted: boolean;
  isCameraOn: boolean;
  audioTrack: MediaStreamTrack | null;
  videoTrack: MediaStreamTrack | null;
  /** Set only for hosts, because only hosts may present. */
  isSharingScreen?: boolean;
  screenVideoTrack?: MediaStreamTrack | null;
  screenAudioTrack?: MediaStreamTrack | null;
};

type AcceptanceRequirementState = {
  type: string;
  surface: string;
  currentVersion: string;
  acceptedVersion: string | null;
  policyVersionId: string;
  acceptanceEventId: string | null;
  isCurrent: boolean;
};

// Messages that change the room for other people. Only hosts may send them.
const OWNER_MESSAGES = new Set([
  "community-mode",
  "display-mode",
  "moderation",
  "room-ended",
  "status-changed",
]);
const MAX_ROOM_JOIN_RETRIES = 3;
const DAILY_RETRY_DELAYS_MS = [0, 2000, 4000, 6000];
const ROOM_JOIN_RETRY_DELAYS_MS = [1500, 3000, 5000];

async function changeDevices(callObject: DailyCallObject, settings: SavedDeviceSettings) {
  if (settings.micId || settings.cameraId) {
    await callObject.setInputDevicesAsync({
      audioDeviceId: settings.micId || undefined,
      videoDeviceId: settings.cameraId || undefined,
    });
  }
  if (settings.speakerId) {
    await callObject
      .setOutputDeviceAsync({ outputDeviceId: settings.speakerId })
      .catch(() => undefined);
  }
}

function getRoomJoinErrorMessage(error: unknown) {
  if (error instanceof Error) {
    return error.message;
  }
  return "Unable to join the live room";
}

function isRetryableRoomJoinError(message: string) {
  const normalized = message.toLowerCase();
  return (
    normalized.includes("not ready yet") ||
    normalized.includes("room is not available yet") ||
    normalized.includes("please try later")
  );
}

export function VideoRoom({
  sessionId,
  roomTokenEndpoint,
  attendanceEndpoint,
  chatEndpoint,
  displayModeEndpoint,
  moderationEndpoint,
  mode,
  isInstructor,
  className: classTitle,
  classTime,
  classDuration,
  registeredCount,
  initialMuted = false,
  initialCameraOn = true,
  initialCommunityMode = false,
  isRecorded = false,
  chatEnabled = true,
  peoplePerPage = null,
  initialRecording = false,
  teaching = null,
  teachingEndpoint,
  questionsEndpoint,
  onSetChatOpen,
  onStatusChanged,
  onLeave,
  onStartSession,
  onEndSession,
  onStartRecording,
  onStopRecording,
  autoRecord = false,
}: VideoRoomProps) {
  const { user } = useAuth();
  const [callObject, setCallObject] = useState<DailyCallObject | null>(null);
  const [participants, setParticipants] = useState<ParticipantTileModel[]>([]);
  const [roomError, setRoomError] = useState("");
  const [isStartingSession, setIsStartingSession] = useState(false);
  const [startSessionError, setStartSessionError] = useState("");
  const [isReady, setIsReady] = useState(false);
  const [isMuted, setIsMuted] = useState(initialMuted);
  const [isCameraOn, setIsCameraOn] = useState(initialCameraOn);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showSelfView, setShowSelfView] = useState(true);
  const [showDeviceSelector, setShowDeviceSelector] = useState(false);
  const joinsMuted = Boolean(teaching);
  // On a phone the panel would cover the presenter.
  const [showChat, setShowChat] = useState(
    () => chatEnabled && !(joinsMuted && !isInstructor && window.innerWidth < 640)
  );
  const [panelTab, setPanelTab] = useState<"controls" | "chat" | "questions">(
    isInstructor ? "controls" : "chat"
  );
  const [mayUnmute, setMayUnmute] = useState(true);
  const [teachingBusy, setTeachingBusy] = useState(false);
  const [teachingNotice, setTeachingNotice] = useState("");
  const [showCaptions, setShowCaptions] = useState(true);
  const [captionsFailed, setCaptionsFailed] = useState(false);
  const [captionLines, setCaptionLines] = useState<CaptionLine[]>([]);
  const captionId = useRef(0);
  const questions = useWorkshopQuestions(
    teaching?.questions ? questionsEndpoint || null : null,
    isInstructor ? 30_000 : 0
  );
  const roomEventsRef = useRef({ refreshQuestions: questions.refresh, onStatusChanged });
  useEffect(() => {
    roomEventsRef.current = { refreshQuestions: questions.refresh, onStatusChanged };
  }, [onStatusChanged, questions.refresh]);
  const [communityMode, setCommunityMode] = useState(initialCommunityMode);
  const [isCommunityModeUpdating, setIsCommunityModeUpdating] = useState(false);
  const [communityModeNotice, setCommunityModeNotice] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isEnding, setIsEnding] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(initialRecording);
  const [recordingNotice, setRecordingNotice] = useState<"" | "started" | "failed">("");
  const stoppingRecordingRef = useRef(false);
  const [raisedHands, setRaisedHands] = useState<Array<{ userId: string; name: string }>>([]);
  const [reaction, setReaction] = useState("");
  const [disconnected, setDisconnected] = useState(false);
  const [moderationNotice, setModerationNotice] = useState("");
  const [visibleTiles, setVisibleTiles] = useState<VisibleTiles>(null);
  const [speakerId, setSpeakerId] = useState("");
  const [presenterUserId, setPresenterUserId] = useState<string | null>(null);
  const [connectionNotice, setConnectionNotice] = useState("");
  // Someone who muted during the call must not come back unmuted.
  const rejoinWithRef = useRef<{ muted: boolean; cameraOn: boolean } | null>(null);
  const appliedVideoRef = useRef<ReadonlyMap<string, string>>(new Map());
  const leavingCallsRef = useRef(new WeakSet<DailyCallObject>());
  const [statusText, setStatusText] = useState("Connecting to the live room...");
  const [joinAttempt, setJoinAttempt] = useState(0);
  const [isAutoRetrying, setIsAutoRetrying] = useState(false);
  const [canRetryJoin, setCanRetryJoin] = useState(false);
  const [pendingAcceptances, setPendingAcceptances] = useState<AcceptanceRequirementState[]>([]);
  const [isRecordingAcceptanceSubmitting, setIsRecordingAcceptanceSubmitting] = useState(false);
  const [acceptanceError, setAcceptanceError] = useState("");
  const hasRecordedJoinRef = useRef(false);
  const currentUserIdRef = useRef(user?.id || "");
  const onLeaveRef = useRef(onLeave);

  useEffect(() => {
    currentUserIdRef.current = user?.id || "";
  }, [user?.id]);

  useEffect(() => {
    onLeaveRef.current = onLeave;
  }, [onLeave]);

  const currentUserName =
    [user?.firstName, user?.lastName].filter(Boolean).join(" ").trim() || user?.email || "You";

  const appendChatMessage = useCallback((message: ChatMessage) => {
    setChatMessages((previous) =>
      previous.some((item) => item.id === message.id) ? previous : [...previous, message]
    );
  }, []);

  useEffect(() => {
    if (!chatEndpoint || !(chatEnabled || joinsMuted)) return;
    let active = true;
    void fetch(chatEndpoint, { cache: "no-store" })
      .then(async (response) => (response.ok ? response.json() : []))
      .then(
        (
          messages: Array<{
            id: string;
            userId: string;
            sender: string;
            text: string;
            type?: "message" | "announcement";
            createdAt: string;
          }>
        ) => {
          if (!active) return;
          setChatMessages(
            messages.map((message) => ({
              id: message.id,
              userId: message.userId,
              sender: message.sender,
              text: message.text,
              time: new Date(message.createdAt).toLocaleTimeString("en-GB", {
                hour: "2-digit",
                minute: "2-digit",
              }),
              isLocal: message.userId === currentUserIdRef.current,
              type: message.type,
            }))
          );
        }
      )
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [chatEnabled, chatEndpoint, joinAttempt, joinsMuted]);

  const mapParticipants = useCallback((nextCallObject: DailyCallObject) => {
    const nextParticipants = Object.values(nextCallObject.participants() || {}).map((participant) =>
      toParticipantModel(participant)
    );
    setParticipants(nextParticipants);
    const local = Object.values(nextCallObject.participants() || {}).find((p) => p.local);
    if (local) {
      const canSend = local.permissions?.canSend;
      setMayUnmute(
        canSend === undefined || typeof canSend === "boolean"
          ? canSend !== false
          : new Set(canSend).has("audio")
      );
      setIsMuted(
        nextCallObject.localAudio
          ? !nextCallObject.localAudio()
          : local.tracks?.audio?.state !== "playable"
      );
    }
  }, []);

  const applyDeviceSettings = useCallback(
    async (settings: SavedDeviceSettings) => {
      if (!callObject) return;

      setSpeakerId(settings.speakerId);
      await changeDevices(callObject, settings);
    },
    [callObject]
  );

  const sendChatMessage = useCallback(
    async (text: string, type: "message" | "announcement" = "message") => {
      if (!callObject || !chatEnabled) return;

      const timestamp = new Date();
      let message: ChatMessage = {
        id: `chat-${timestamp.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
        userId: user?.id,
        sender: currentUserName,
        text,
        time: timestamp.toLocaleTimeString("en-GB", {
          hour: "2-digit",
          minute: "2-digit",
        }),
        isLocal: true,
        type,
      };

      if (chatEndpoint) {
        const response = await fetch(chatEndpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text, type }),
        });
        const saved = (await response.json().catch(() => null)) as {
          id?: string;
          userId?: string;
          sender?: string;
          text?: string;
          type?: "message" | "announcement";
          createdAt?: string;
          message?: string;
        } | null;
        if (!response.ok || !saved?.id)
          throw new Error(saved?.message || "Unable to send message.");
        message = {
          id: saved.id,
          userId: saved.userId,
          sender: saved.sender || currentUserName,
          text: saved.text || text,
          time: new Date(saved.createdAt || timestamp).toLocaleTimeString("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
          }),
          isLocal: true,
          type: saved.type || type,
        };
      }

      appendChatMessage(message);
      try {
        callObject.sendAppMessage({ type: "chat-message", message }, "*");
      } catch (error) {
        // The message is already saved, so an error here would only invite a duplicate.
        console.error("Unable to broadcast chat message", error);
      }
    },
    [appendChatMessage, callObject, currentUserName, chatEnabled, chatEndpoint, user?.id]
  );

  // Receive only the video on screen. Audio always stays on for everyone.
  useEffect(() => {
    if (!callObject) return;
    const remote = participants.filter((participant) => !participant.isLocal);
    const plan = planVideoSubscriptions({
      participantIds: remote.map((participant) => participant.id),
      // The gallery reports small copies of these, but focus view shows them large.
      alwaysVisibleIds: communityMode
        ? []
        : remote.filter((participant) => participant.isInstructor).map(({ id }) => id),
      sharingIds: remote.filter((participant) => participant.isSharingScreen).map(({ id }) => id),
      visible: visibleTiles,
      pixelRatio: window.devicePixelRatio,
      applied: appliedVideoRef.current,
    });
    try {
      if (Object.keys(plan.tracks).length) callObject.updateParticipants(plan.tracks);
      appliedVideoRef.current = plan.applied;
    } catch (error) {
      console.error("Unable to update video subscriptions", error);
      return;
    }
    if (Object.keys(plan.layers).length)
      void callObject.updateReceiveSettings(plan.layers).catch(() => undefined);
  }, [callObject, communityMode, participants, visibleTiles]);

  const localParticipant = participants.find((participant) => participant.isLocal);
  const instructorParticipant =
    participants.find(
      (participant) => participant.isInstructor && participant.userId === presenterUserId
    ) ||
    participants.find((participant) => participant.isInstructor) ||
    null;
  const otherParticipants = participants.filter(
    (participant) =>
      !participant.isLocal && (isInstructor || participant.id !== instructorParticipant?.id)
  );
  const screenSharer =
    participants.find((participant) => !participant.isLocal && participant.screenVideoTrack) ||
    null;
  const joinedCount = Math.max(1, participants.length);

  const leaveRoom = useCallback(
    async (
      targetCallObject: DailyCallObject | null,
      suppressCallback = false,
      reason: "left" | "ended" | "removed" = "left"
    ) => {
      if (!targetCallObject) {
        if (!suppressCallback) onLeaveRef.current(reason);
        return;
      }

      if (leavingCallsRef.current.has(targetCallObject)) return;
      leavingCallsRef.current.add(targetCallObject);
      setIsReady(false);
      setParticipants([]);

      if (hasRecordedJoinRef.current) {
        const localParticipant = Object.values(targetCallObject.participants() || {}).find(
          (participant) => Boolean(participant.local)
        );
        if (attendanceEndpoint)
          await fetch(attendanceEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "left",
              dailyParticipantId: localParticipant?.session_id || null,
            }),
          }).catch(() => undefined);
        hasRecordedJoinRef.current = false;
      }

      await releaseManagedCallObject(targetCallObject);
      setCallObject(null);
      setIsReady(false);

      if (!suppressCallback) {
        onLeaveRef.current(reason);
      }
    },
    [attendanceEndpoint]
  );

  useEffect(() => {
    setDisconnected(false);
    rejoinWithRef.current = null;
    setModerationNotice("");
    setJoinAttempt(0);
    setRoomError("");
    setCanRetryJoin(false);
    setIsAutoRetrying(false);
    setPendingAcceptances([]);
    setAcceptanceError("");
    setStatusText("Connecting to the live room...");
  }, [sessionId]);

  useEffect(() => {
    let cancelled = false;
    let joined = false;
    let nextCallObject: DailyCallObject | null = null;
    let retryTimeout: ReturnType<typeof setTimeout> | null = null;

    if (!sessionId) {
      setRoomError("This live room is not configured yet.");
      return;
    }

    void (async () => {
      try {
        const response = await fetch(roomTokenEndpoint, {
          method: "POST",
          cache: "no-store",
        });
        const payload = (await response.json().catch(() => ({}))) as {
          token?: string;
          roomUrl?: string;
          communityModeEnabled?: boolean;
          focusedPresenterUserId?: string | null;
          defaultMicMuted?: boolean;
          defaultCameraOff?: boolean;
          code?: string;
          requiredAcceptances?: AcceptanceRequirementState[];
          message?: string;
        };

        if (
          !response.ok &&
          payload.code === "LEGAL_ACCEPTANCE_REQUIRED" &&
          Array.isArray(payload.requiredAcceptances)
        ) {
          setPendingAcceptances(payload.requiredAcceptances);
          setRoomError("");
          setCanRetryJoin(false);
          setIsAutoRetrying(false);
          setStatusText("Additional acknowledgement required before you can join.");
          return;
        }

        if (!response.ok || !payload.token || !payload.roomUrl) {
          throw new Error(payload.message || "Unable to join the live room");
        }

        if (cancelled) return;

        const rejoinWith = rejoinWithRef.current;
        const startAudioOff = joinsMuted
          ? true
          : rejoinWith
            ? rejoinWith.muted
            : mode === "retreat" && !isInstructor
              ? initialMuted
              : (payload.defaultMicMuted ?? initialMuted);
        const startVideoOff = rejoinWith
          ? !rejoinWith.cameraOn
          : mode === "retreat" && !isInstructor
            ? !initialCameraOn
            : (payload.defaultCameraOff ?? !initialCameraOn);
        setPresenterUserId(payload.focusedPresenterUserId || null);
        setConnectionNotice("");
        setIsScreenSharing(false);
        setIsMuted(startAudioOff);
        setIsCameraOn(!startVideoOff);

        nextCallObject = await createManagedCallObject();
        appliedVideoRef.current = new Map();
        if (cancelled) {
          await releaseManagedCallObject(nextCallObject);
          return;
        }

        const syncParticipants = () => {
          if (!cancelled) mapParticipants(nextCallObject!);
        };
        const handleDisconnected = () => {
          if (cancelled || !nextCallObject || leavingCallsRef.current.has(nextCallObject)) return;
          cancelled = true;
          setDisconnected(true);
          setIsReady(false);
          setParticipants([]);
          setChatMessages([]);
          setRaisedHands([]);
          setReaction("");
          setModerationNotice("");
          void leaveRoom(nextCallObject, true);
        };
        nextCallObject.on("left-meeting", handleDisconnected);
        nextCallObject.on("error", () => {
          if (joined) handleDisconnected();
        });
        nextCallObject.on("network-quality-change", ({ networkState }) => {
          if (cancelled) return;
          if (networkState === "bad")
            setConnectionNotice("Your connection is weak. Turning your camera off may help.");
          else if (networkState === "good") setConnectionNotice("");
        });
        // Browsers have their own "Stop sharing" button and a picker that can be cancelled.
        nextCallObject.on("local-screen-share-started", () => setIsScreenSharing(true));
        nextCallObject.on("local-screen-share-stopped", () => setIsScreenSharing(false));
        nextCallObject.on("local-screen-share-canceled", () => setIsScreenSharing(false));
        const handleRoomMessage = (event?: unknown) => {
          if (cancelled) return;
          const { data: payloadData, fromId } = (event || {}) as {
            data?: Record<string, unknown>;
            fromId?: string;
          };
          if (!payloadData || typeof payloadData.type !== "string") return;
          // Anyone in the room can send any message, so trust who Daily says sent it, not its contents.
          const sender = fromId ? nextCallObject?.participants()[fromId] : undefined;
          if (OWNER_MESSAGES.has(payloadData.type) && !sender?.owner) return;

          if (payloadData.type === "community-mode") {
            setCommunityMode(Boolean(payloadData.enabled));
          }

          if (payloadData.type === "display-mode") {
            setCommunityMode(payloadData.mode === "gallery");
            if ("presenterUserId" in payloadData)
              setPresenterUserId(
                payloadData.presenterUserId ? String(payloadData.presenterUserId) : null
              );
          }

          if (payloadData.type === "raise-hand") {
            if (!sender) return;
            const handUserId = sender.user_id || sender.session_id;
            const handName = sender.user_name || "Guest";
            if (payloadData.raised) {
              setRaisedHands((current) =>
                current.some((item) => item.userId === handUserId)
                  ? current
                  : [...current, { userId: handUserId, name: handName }]
              );
            } else {
              setRaisedHands((current) => current.filter((item) => item.userId !== handUserId));
            }
          }

          if (payloadData.type === "reaction") {
            setReaction(String(payloadData.reaction || ""));
            window.setTimeout(() => setReaction(""), 1800);
          }

          if (payloadData.type === "status-changed") void roomEventsRef.current.onStatusChanged?.();
          // Only hosts need to hear about a new question. Attendees hear when a host answers.
          if (payloadData.type === "questions-changed" && (isInstructor || sender?.owner))
            void roomEventsRef.current.refreshQuestions();

          if (payloadData.type === "moderation" && payloadData.action === "mute-all") {
            if (isInstructor || !joinsMuted || !nextCallObject?.localAudio()) return;
            nextCallObject.setLocalAudio(false);
            setIsMuted(true);
            setModerationNotice("Everyone has been muted.");
            return;
          }

          if (payloadData.type === "moderation") {
            const local = Object.values(nextCallObject?.participants() || {}).find(
              (item) => item.local
            );
            if (
              payloadData.targetSessionId
                ? payloadData.targetSessionId !== local?.session_id
                : payloadData.targetUserId !== (local?.user_id || currentUserIdRef.current)
            )
              return;
            if (payloadData.action === "mute") {
              setIsMuted(true);
              setModerationNotice(
                "Your instructor muted your microphone. You can unmute when you’re ready."
              );
              void nextCallObject?.setLocalAudio(false);
            }

            if (payloadData.action === "remove") {
              setStatusText("The instructor has removed you from class.");
              void leaveRoom(nextCallObject, false, "removed");
            }
          }

          if (payloadData.type === "room-ended") {
            setStatusText("Class has ended.");
            void leaveRoom(nextCallObject, false, "ended");
          }

          if (payloadData.type === "chat-message") {
            const message = payloadData.message as ChatMessage | undefined;
            if (!message || typeof message.id !== "string" || typeof message.text !== "string") {
              return;
            }
            if (!sender) return;
            appendChatMessage({
              id: message.id,
              text: message.text,
              time: String(message.time || ""),
              userId: sender.user_id || sender.session_id,
              sender: sender.user_name || "Guest",
              type: message.type === "announcement" && sender.owner ? "announcement" : "message",
              isLocal: sender.user_id === currentUserIdRef.current,
            });
          }
        };

        nextCallObject.on("participant-joined", syncParticipants);
        nextCallObject.on("participant-updated", syncParticipants);
        nextCallObject.on("participant-left", syncParticipants);
        nextCallObject.on("app-message", handleRoomMessage);
        if (joinsMuted) {
          nextCallObject.on("recording-started", () => {
            stoppingRecordingRef.current = false;
            setIsRecording(true);
            setRecordingNotice("started");
          });
          nextCallObject.on("recording-stopped", () => {
            setIsRecording(false);
            setRecordingNotice(stoppingRecordingRef.current ? "" : "failed");
          });
          nextCallObject.on("recording-error", () => {
            setIsRecording(false);
            setRecordingNotice("failed");
          });
          nextCallObject.on("transcription-started", () => setCaptionsFailed(false));
          nextCallObject.on("transcription-stopped", () => setCaptionsFailed(true));
          nextCallObject.on("transcription-error", () => setCaptionsFailed(true));
          nextCallObject.on("transcription-message", ({ participantId, text }) => {
            if (cancelled || !text.trim()) return;
            // Daily lists this person under "local", not their session ID.
            const speaker = Object.values(nextCallObject?.participants() || {}).find(
              (item) => item.session_id === participantId
            );
            const name = speaker?.user_name || "Speaker";
            const line = { id: ++captionId.current, name, text: text.trim() };
            setCaptionLines((current) => [...current.slice(-3), line]);
          });
        }

        const deviceSettings = loadSavedDeviceSettings();
        setSpeakerId(deviceSettings.speakerId);
        if (deviceSettings.speakerId) {
          await nextCallObject
            .setOutputDeviceAsync({ outputDeviceId: deviceSettings.speakerId })
            .catch(() => undefined);
        }

        if (cancelled) {
          await releaseManagedCallObject(nextCallObject);
          return;
        }
        await nextCallObject.join({
          url: payload.roomUrl,
          token: payload.token,
          // The name comes from the signed token, so nobody can join under another name.
          subscribeToTracksAutomatically: false,
          ...(deviceSettings.micId ? { audioSource: deviceSettings.micId } : {}),
          ...(deviceSettings.cameraId ? { videoSource: deviceSettings.cameraId } : {}),
          startAudioOff,
          startVideoOff,
        });

        if (cancelled) {
          await releaseManagedCallObject(nextCallObject);
          return;
        }

        hasRecordedJoinRef.current = true;
        const localParticipant = Object.values(nextCallObject.participants() || {}).find(
          (participant) => Boolean(participant.local)
        );
        if (attendanceEndpoint) {
          await fetch(attendanceEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: "joined",
              dailyParticipantId: localParticipant?.session_id || null,
            }),
          }).catch(() => undefined);
        }

        if (cancelled) return;
        joined = true;
        mapParticipants(nextCallObject);
        setCommunityMode(Boolean(payload.communityModeEnabled));
        setCallObject(nextCallObject);
        setIsReady(true);
        setRoomError("");
        setPendingAcceptances([]);
        setAcceptanceError("");
        setCanRetryJoin(false);
        setIsAutoRetrying(false);
        setStatusText("Live now");
      } catch (error) {
        if (cancelled) return;
        if (nextCallObject) {
          await releaseManagedCallObject(nextCallObject);
          nextCallObject = null;
        }

        const message = getRoomJoinErrorMessage(error);
        const retryable = isRetryableRoomJoinError(message);

        if (retryable && joinAttempt < MAX_ROOM_JOIN_RETRIES) {
          const delay =
            ROOM_JOIN_RETRY_DELAYS_MS[joinAttempt] || ROOM_JOIN_RETRY_DELAYS_MS.at(-1) || 3000;
          setStatusText("The studio is still opening. Retrying shortly...");
          setRoomError("");
          setCanRetryJoin(true);
          setIsAutoRetrying(true);
          retryTimeout = setTimeout(() => {
            if (!cancelled) {
              setJoinAttempt((attempt) => attempt + 1);
            }
          }, delay);
          return;
        }

        setIsAutoRetrying(false);
        setCanRetryJoin(retryable);
        setRoomError(message);
      }
    })();

    return () => {
      cancelled = true;
      if (retryTimeout) {
        clearTimeout(retryTimeout);
      }
      void leaveRoom(nextCallObject, true, "left");
    };
  }, [
    appendChatMessage,
    isInstructor,
    mode,
    initialCameraOn,
    initialMuted,
    joinAttempt,
    joinsMuted,
    leaveRoom,
    mapParticipants,
    roomTokenEndpoint,
    sessionId,
    attendanceEndpoint,
  ]);

  // Told once, when a host changes it. Daily itself mutes them and refuses to unmute them.
  const canSpeak = !teaching || isInstructor || mayUnmute;
  const couldSpeakRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (!isReady) {
      couldSpeakRef.current = null;
      return;
    }
    const before = couldSpeakRef.current;
    couldSpeakRef.current = canSpeak;
    if (before === null || before === canSpeak) return;
    setModerationNotice(
      canSpeak
        ? "You can now unmute when you’d like to speak."
        : "Attendee microphones are off for now."
    );
  }, [canSpeak, isReady]);

  const patchTeaching = useCallback(
    async (change: { attendeesMayUnmute: boolean } | { captions: "start" }) => {
      const response = await fetch(teachingEndpoint || "", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(change),
      });
      const payload = (await response.json().catch(() => null)) as {
        data?: { dailySyncStatus?: string };
        error?: { message?: string };
      } | null;
      if (!response.ok)
        throw new Error(payload?.error?.message || "That didn’t work. Please try again.");
      return payload?.data;
    },
    [teachingEndpoint]
  );
  const startCaptions = useCallback(
    async (isCurrent: () => boolean = () => true) => {
      // Daily refuses for the first few seconds after a room fills, so try again before giving up.
      for (const delay of DAILY_RETRY_DELAYS_MS) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (!isCurrent()) return;
        try {
          await patchTeaching({ captions: "start" });
          if (isCurrent()) setCaptionsFailed(false);
          return;
        } catch {
          // Tried again below, or reported once every attempt has failed.
        }
      }
      if (isCurrent()) setCaptionsFailed(true);
    },
    [patchTeaching]
  );
  const sessionStarted = !onStartSession;
  const hostsCaptions = Boolean(isInstructor && teachingEndpoint && teaching?.captions);
  useEffect(() => {
    // Also covers a host returning after the room emptied. Starting twice does no harm.
    if (!hostsCaptions || !sessionStarted || !isReady) return;
    let current = true;
    void startCaptions(() => current);
    return () => {
      current = false;
    };
  }, [hostsCaptions, isReady, sessionStarted, startCaptions]);

  // The saved state covers anyone who joined after recording began.
  useEffect(() => {
    if (joinsMuted) setIsRecording(initialRecording);
  }, [initialRecording, joinsMuted]);
  const startRecordingRef = useRef(onStartRecording);
  // Read once per attempt, because the saved state changes while the attempts are running.
  const autoRecordRef = useRef(autoRecord);
  useEffect(() => {
    startRecordingRef.current = onStartRecording;
    autoRecordRef.current = autoRecord;
  });
  useEffect(() => {
    if (!autoRecordRef.current || !sessionStarted || !isReady) return;
    let current = true;
    void (async () => {
      for (const [attempt, delay] of DAILY_RETRY_DELAYS_MS.entries()) {
        if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
        if (!current) return;
        const lastAttempt = attempt === DAILY_RETRY_DELAYS_MS.length - 1;
        try {
          await startRecordingRef.current?.({ automatic: true, lastAttempt });
          return;
        } catch {
          if (lastAttempt && current) setRecordingNotice("failed");
        }
      }
    })();
    return () => {
      current = false;
    };
  }, [isReady, sessionStarted]);

  const attendeeIds = () => participants.filter((item) => !item.isLocal && !item.isInstructor);
  const muteAll = () => {
    if (!callObject) return;
    try {
      // Tell them first, while their browser still knows it was unmuted.
      callObject.sendAppMessage({ type: "moderation", action: "mute-all" }, "*");
      const updates = Object.fromEntries(attendeeIds().map(({ id }) => [id, { setAudio: false }]));
      if (Object.keys(updates).length) callObject.updateParticipants(updates);
      setTeachingNotice("All attendees have been muted.");
    } catch {
      setTeachingNotice("Unable to mute everyone. Please try again.");
    }
  };
  const changeTeaching = async (action: () => Promise<string>) => {
    setTeachingBusy(true);
    setTeachingNotice("");
    try {
      const notice = await action();
      await onStatusChanged?.();
      callObject?.sendAppMessage({ type: "status-changed" }, "*");
      setTeachingNotice(notice);
    } catch (changeError) {
      setTeachingNotice(
        changeError instanceof Error ? changeError.message : "That didn’t work. Please try again."
      );
    } finally {
      setTeachingBusy(false);
    }
  };
  const announceQuestions = () => {
    try {
      // Says only that something changed. The questions themselves come from the server.
      callObject?.sendAppMessage({ type: "questions-changed" }, "*");
    } catch {
      // Hosts also check for new questions every 30 seconds.
    }
  };
  const makePresenter = async (presenter: string) => {
    if (!displayModeEndpoint) return;
    const response = await fetch(displayModeEndpoint, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: communityMode ? "gallery" : "presenter",
        focusedPresenterUserId: presenter,
      }),
    }).catch(() => null);
    if (!response?.ok) {
      setModerationNotice("Unable to change the presenter. Please try again.");
      return;
    }
    setPresenterUserId(presenter);
    callObject?.sendAppMessage(
      {
        type: "display-mode",
        mode: communityMode ? "gallery" : "presenter",
        presenterUserId: presenter,
      },
      "*"
    );
  };

  const toggleLocalAudio = async () => {
    if (!callObject) return;
    if (!canSpeak) {
      setModerationNotice("Attendee microphones are off for now.");
      return;
    }
    const nextValue = !isMuted;
    try {
      await callObject.setLocalAudio(!nextValue);
      mapParticipants(callObject);
    } catch {
      setModerationNotice(
        "Unable to change your microphone. Check your browser’s microphone permission and try again."
      );
      mapParticipants(callObject);
    }
  };

  const toggleLocalVideo = async () => {
    if (!callObject) return;
    const nextValue = !isCameraOn;
    setIsCameraOn(nextValue);
    await callObject.setLocalVideo(nextValue);
  };

  useEffect(() => {
    const sync = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      void document.documentElement
        .requestFullscreen()
        .catch(() => setStatusText("Fullscreen is unavailable in this browser."));
    } else {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, []);

  const broadcastModeration = async (
    action: "mute" | "remove",
    participantId: string,
    targetUserId: string
  ) => {
    if (!callObject?.sendAppMessage) return;
    if (moderationEndpoint) {
      const response = await fetch(moderationEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, participantId }),
      });
      if (!response.ok) {
        const payload = (await response.json().catch(() => null)) as { message?: string } | null;
        setStatusText(payload?.message || "Unable to moderate this participant.");
        return;
      }
    }
    try {
      if (action === "mute") callObject.updateParticipant?.(participantId, { setAudio: false });
      await callObject.sendAppMessage(
        { type: "moderation", action, targetUserId, targetSessionId: participantId },
        participantId
      );
    } catch {
      setStatusText("Unable to moderate this participant. Please try again.");
    }
  };

  const updateCommunityMode = async (nextValue: boolean) => {
    if (!displayModeEndpoint || nextValue === communityMode || isCommunityModeUpdating) return;

    setIsCommunityModeUpdating(true);
    setCommunityModeNotice("");
    try {
      const response = await fetch(displayModeEndpoint, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: nextValue ? "gallery" : "presenter" }),
      });
      const payload = (await response.json().catch(() => null)) as {
        dailySyncStatus?: string;
        focusedPresenterUserId?: string | null;
        message?: string;
      } | null;
      if (!response.ok) {
        setCommunityModeNotice(
          payload?.message || "Unable to update participant visibility right now."
        );
        return;
      }
      if (payload?.dailySyncStatus === "failed") {
        setCommunityModeNotice(
          "Participant visibility could not be changed for everyone. Please try again."
        );
        return;
      }

      setCommunityMode(nextValue);
      if (teaching) setPresenterUserId(payload?.focusedPresenterUserId || null);
      try {
        await callObject?.sendAppMessage?.(
          displayModeEndpoint
            ? {
                type: "display-mode",
                mode: nextValue ? "gallery" : "presenter",
                presenterUserId: payload?.focusedPresenterUserId || null,
              }
            : { type: "community-mode", enabled: nextValue },
          "*"
        );
        setCommunityModeNotice(
          nextValue
            ? "Community mode is on. Attendees can now see each other."
            : "Focus mode is on. Attendees can now see only you and themselves."
        );
      } catch {
        setCommunityModeNotice(
          "Visibility permissions changed, but attendee screens may take a moment to refresh."
        );
      }
    } catch {
      setCommunityModeNotice("Unable to update participant visibility right now.");
    } finally {
      setIsCommunityModeUpdating(false);
    }
  };

  const toggleScreenShare = async () => {
    if (!isInstructor || !callObject) return;
    if (isScreenSharing) callObject.stopScreenShare();
    // Slides and documents need sharp text more than smooth motion.
    else callObject.startScreenShare({ screenVideoSendSettings: "detail-optimized" });
  };

  const toggleRaisedHand = async () => {
    const participantId = localParticipant?.userId || user?.id;
    if (!callObject?.sendAppMessage || !participantId) return;
    const raised = !raisedHands.some((item) => item.userId === participantId);
    setRaisedHands((current) =>
      raised
        ? [...current, { userId: participantId, name: localParticipant?.name || currentUserName }]
        : current.filter((item) => item.userId !== participantId)
    );
    await callObject.sendAppMessage(
      {
        type: "raise-hand",
        userId: participantId,
        name: localParticipant?.name || currentUserName,
        raised,
      },
      "*"
    );
  };

  const sendReaction = async () => {
    setReaction("👏");
    await callObject?.sendAppMessage?.({ type: "reaction", reaction: "👏", userId: user?.id }, "*");
    window.setTimeout(() => setReaction(""), 1800);
  };

  const endSession = async () => {
    if (!onEndSession) return;
    if (!window.confirm("End this session for everyone? Participants will be disconnected.")) {
      return;
    }
    setIsEnding(true);
    try {
      if (isRecording && onStopRecording) {
        stoppingRecordingRef.current = true;
        await onStopRecording();
        setIsRecording(false);
      }
      await onEndSession();
      await callObject?.sendAppMessage?.({ type: "room-ended" }, "*");
      await leaveRoom(callObject, false, "ended");
    } finally {
      setIsEnding(false);
    }
  };

  const requiresOnlyRecordingNotice =
    pendingAcceptances.length > 0 &&
    pendingAcceptances.every((acceptance) => acceptance.type === "recording_notice");

  const acceptRecordingNotice = async () => {
    if (!requiresOnlyRecordingNotice) return;

    setIsRecordingAcceptanceSubmitting(true);
    setAcceptanceError("");

    try {
      await Promise.all(
        pendingAcceptances.map((acceptance) =>
          fetch("/api/me/acceptances", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              type: acceptance.type,
              surface: acceptance.surface,
              metadataJson: {
                sessionId,
                isRecorded,
                chatEnabled,
              },
            }),
          }).then(async (response) => {
            if (!response.ok) {
              const payload = (await response.json().catch(() => null)) as {
                message?: string;
              } | null;
              throw new Error(payload?.message || "Failed to record acknowledgement.");
            }
          })
        )
      );
      setPendingAcceptances([]);
      setJoinAttempt((attempt) => attempt + 1);
      setStatusText("Recording acknowledgement saved. Reconnecting...");
    } catch (error) {
      setAcceptanceError(
        error instanceof Error ? error.message : "Failed to record acknowledgement."
      );
    } finally {
      setIsRecordingAcceptanceSubmitting(false);
    }
  };

  const isPresenter =
    !presenterUserId || presenterUserId === (localParticipant?.userId || user?.id);
  const openQuestions =
    questions.questions?.filter((question) => question.status === "open").length || 0;
  const panelTabs = [
    ...(isInstructor ? [["controls", "Controls"] as const] : []),
    ...(teaching?.chat ? [["chat", "Chat"] as const] : []),
    ...(teaching?.questions
      ? [
          [
            "questions",
            isInstructor && openQuestions ? `Questions (${openQuestions})` : "Questions",
          ] as const,
        ]
      : []),
  ];
  const tab = (panelTabs.find(([key]) => key === panelTab) || panelTabs[0])?.[0];
  const visibilityControls =
    isReady && isInstructor && displayModeEndpoint ? (
      <div className="bg-video-panel flex flex-col gap-3 rounded-lg border border-white/5 px-3 py-2.5 text-xs text-white/70">
        <div>
          <p className="font-medium text-white">Participant visibility</p>
          <p className="mt-0.5">
            {communityMode
              ? "Community mode: attendees can see the instructor, themselves and each other."
              : "Focus mode: attendees can see only the instructor and themselves; the instructor can still see everyone."}
          </p>
          {communityModeNotice ? (
            <p className="mt-1 text-white" role="status" aria-live="polite">
              {communityModeNotice}
            </p>
          ) : null}
        </div>
        <div
          className="flex shrink-0 rounded-lg border border-white/10 bg-black/20 p-1"
          role="group"
          aria-label="Participant visibility mode"
        >
          <button
            type="button"
            aria-pressed={!communityMode}
            disabled={isCommunityModeUpdating}
            onClick={() => void updateCommunityMode(false)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-2 transition-colors disabled:cursor-wait disabled:opacity-60 ${
              !communityMode ? "bg-white text-black" : "text-white/70 hover:bg-white/10"
            }`}
          >
            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            Focus
          </button>
          <button
            type="button"
            aria-pressed={communityMode}
            disabled={isCommunityModeUpdating}
            onClick={() => void updateCommunityMode(true)}
            className={`flex items-center gap-1.5 rounded-md px-3 py-2 transition-colors disabled:cursor-wait disabled:opacity-60 ${
              communityMode ? "bg-brand-accent text-white" : "text-white/70 hover:bg-white/10"
            }`}
          >
            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            Community
          </button>
        </div>
      </div>
    ) : null;
  const teachingPanel = teaching ? (
    <>
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
        <div role="group" aria-label="Panel" className="flex gap-1 text-sm">
          {panelTabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setPanelTab(key)}
              className={`rounded-md px-2.5 py-1.5 text-sm ${tab === key ? "bg-white font-medium text-black" : "font-normal text-white/75 hover:bg-white/10 hover:text-white"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Close panel"
          onClick={() => setShowChat(false)}
          className="rounded p-1 text-white hover:bg-white/10"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {tab === "controls" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {visibilityControls}
          <TeachingControls
            attendeesMayUnmute={teaching.attendeesMayUnmute}
            chatAvailable={teaching.chat && Boolean(onSetChatOpen)}
            chatOpen={chatEnabled}
            busy={teachingBusy}
            notice={teachingNotice}
            onMuteAll={muteAll}
            onMicrophones={(attendeesMayUnmute) =>
              void changeTeaching(async () => {
                const result = await patchTeaching({ attendeesMayUnmute });
                if (result?.dailySyncStatus === "failed")
                  throw new Error(
                    "Saved, but not everyone in the room was updated. Choose the other option, then this one again."
                  );
                return attendeesMayUnmute
                  ? "Attendees can now unmute. Nobody’s microphone was switched on."
                  : "Attendees have been muted and can’t unmute.";
              })
            }
            onChat={(open) =>
              void changeTeaching(async () => {
                await onSetChatOpen?.(open);
                return open
                  ? "Chat is open."
                  : "Chat is closed. Earlier messages can still be read.";
              })
            }
          />
        </div>
      ) : tab === "questions" ? (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-3 text-white">
          {isInstructor ? (
            <HostQuestionList
              questions={questions.questions}
              error={questions.error}
              onChange={async (id, change) => {
                await questions.change(id, change);
                announceQuestions();
              }}
            />
          ) : (
            <>
              <AskQuestionForm
                onAsk={async (text) => {
                  await questions.ask(text);
                  announceQuestions();
                }}
              />
              <AttendeeQuestionList questions={questions.questions} />
            </>
          )}
        </div>
      ) : tab === "chat" ? (
        <ChatPanel
          embedded
          closed={!chatEnabled}
          messages={chatMessages}
          onClose={() => setShowChat(false)}
          onSendMessage={(text) => sendChatMessage(text)}
          onSendAnnouncement={
            isInstructor && chatEndpoint
              ? (text) => sendChatMessage(text, "announcement")
              : undefined
          }
          onAddToQuestions={isInstructor && teaching.questions ? questions.addFromChat : undefined}
        />
      ) : null}
    </>
  ) : null;

  if (disconnected) {
    return (
      <div className="bg-video-backdrop fixed inset-0 z-100 flex items-center justify-center p-4 text-white">
        <section
          aria-labelledby="call-disconnected"
          className="bg-video-panel max-w-md space-y-4 rounded-xl border border-white/10 p-6 text-center"
        >
          <h2 id="call-disconnected" className="text-xl">
            You’re no longer in the workshop
          </h2>
          <p role="status" className="text-sm text-white/80">
            Your connection has ended. Video, audio and live chat have stopped. This can happen if
            the instructor removes you or the connection is lost.
          </p>
          <button
            type="button"
            onClick={() => {
              rejoinWithRef.current = { muted: isMuted, cameraOn: isCameraOn };
              setDisconnected(false);
              setStatusText("Rejoining the workshop...");
              setJoinAttempt((attempt) => attempt + 1);
            }}
            className="rounded-md bg-white px-4 py-2 text-sm text-black"
          >
            Rejoin
          </button>
          <button
            type="button"
            onClick={() => onLeaveRef.current("left")}
            className="ml-3 rounded-md border border-white/15 px-4 py-2 text-sm text-white transition-colors hover:bg-white/10"
          >
            Back to workshop
          </button>
        </section>
      </div>
    );
  }

  if (pendingAcceptances.length > 0) {
    return (
      <div className="bg-video-backdrop fixed inset-0 z-100 flex items-center justify-center p-4 text-white">
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="recording-acceptance-title"
          tabIndex={-1}
          autoFocus
          className="bg-video-panel max-w-lg space-y-4 rounded-xl border border-white/10 p-6"
        >
          <h2 id="recording-acceptance-title" className="text-xl">
            {requiresOnlyRecordingNotice
              ? "Recording acknowledgement required"
              : "Update your current acceptances"}
          </h2>
          {requiresOnlyRecordingNotice ? (
            <>
              <p className="text-sm text-white/70">
                This session is recorded. The instructor is intentionally recorded. Participants are
                not intended to be recorded, but incidental capture may happen if you unmute, turn
                on camera, or use chat.
              </p>
              <p className="text-sm text-white/70">
                Chat: {chatEnabled ? "Enabled." : "Disabled."}
              </p>
              <div className="flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={() => void acceptRecordingNotice()}
                  disabled={isRecordingAcceptanceSubmitting}
                  className="rounded-md bg-white px-4 py-2 text-sm text-black transition-colors hover:bg-white/90 disabled:opacity-60"
                >
                  {isRecordingAcceptanceSubmitting
                    ? "Saving acknowledgement..."
                    : "I understand and want to join"}
                </button>
                <button
                  type="button"
                  onClick={() => onLeaveRef.current("left")}
                  className="rounded-md border border-white/15 px-4 py-2 text-sm text-white transition-colors hover:bg-white/10"
                >
                  Go back
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm text-white/70">
                One or more required legal acceptances are out of date. Update them before joining
                the live room.
              </p>
              <ul className="space-y-2 text-sm text-white/70">
                {pendingAcceptances.map((acceptance) => (
                  <li key={`${acceptance.type}:${acceptance.currentVersion}`}>
                    {acceptance.type.replaceAll("_", " ")}: current version{" "}
                    {acceptance.currentVersion}
                  </li>
                ))}
              </ul>
              <div className="flex flex-col gap-3 sm:flex-row">
                <a
                  href={
                    pendingAcceptances.some((acceptance) => acceptance.type === "health_data")
                      ? "/dashboard/health"
                      : "/dashboard/account"
                  }
                  className="rounded-md bg-white px-4 py-2 text-center text-sm text-black transition-colors hover:bg-white/90"
                >
                  Review and update
                </a>
                <button
                  type="button"
                  onClick={() => onLeaveRef.current("left")}
                  className="rounded-md border border-white/15 px-4 py-2 text-sm text-white transition-colors hover:bg-white/10"
                >
                  Go back
                </button>
              </div>
            </>
          )}
          {acceptanceError ? (
            <p role="alert" className="text-sm text-red-300">
              {acceptanceError}
            </p>
          ) : null}
        </div>
      </div>
    );
  }

  if (roomError) {
    return (
      <div className="bg-video-backdrop fixed inset-0 z-100 flex items-center justify-center p-4 text-white">
        <div className="bg-video-panel max-w-sm space-y-4 rounded-xl border border-white/10 p-6 text-center">
          <h2 className="text-xl">Unable to enter room</h2>
          <p role="alert" className="text-sm text-white/60">
            {roomError}
          </p>
          <div className="flex flex-col gap-3">
            {canRetryJoin ? (
              <button
                type="button"
                onClick={() => {
                  setRoomError("");
                  setStatusText("Retrying connection...");
                  setIsAutoRetrying(false);
                  setJoinAttempt((attempt) => attempt + 1);
                }}
                className="rounded-md border border-white/15 px-4 py-2 text-sm text-white transition-colors hover:bg-white/10"
              >
                Retry
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => onLeaveRef.current("left")}
              className="text-sm text-white/70 underline"
            >
              Go back
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-video-backdrop fixed inset-0 z-100 flex flex-col text-white">
      <header
        className={`${isFullscreen ? "hidden" : "flex"} bg-video-backdrop/90 shrink-0 flex-wrap items-center justify-between border-b border-white/5 px-4 py-2.5`}
      >
        <div className="flex min-w-0 items-center gap-3">
          <div
            className={`h-2 w-2 rounded-full ${isReady ? "animate-pulse bg-red-500" : "bg-amber-400"}`}
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm">{classTitle}</h1>
            <p className="text-xs text-white/50">
              {classTime} · {classDuration}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {teaching && isRecorded && sessionStarted ? (
            <p
              role="status"
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs ${isRecording ? "bg-red-500/20 text-red-100" : "bg-white/5 text-white/80"}`}
            >
              <span
                aria-hidden="true"
                className={`h-2 w-2 rounded-full ${isRecording ? "bg-red-400" : "border border-current"}`}
              />
              {isRecording ? "Recording" : "Not recording"}
            </p>
          ) : null}
          <div className="flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1.5 text-xs text-white/60">
            <Users className="h-3.5 w-3.5" />
            <span>
              {joinedCount}/{registeredCount}
            </span>
          </div>

          <button
            type="button"
            aria-label="Leave"
            onClick={() => void leaveRoom(callObject, false, "left")}
            className="flex items-center gap-1.5 rounded-full bg-red-500/20 px-3 py-1.5 text-xs text-red-400 transition-colors hover:bg-red-500/30"
          >
            <Phone className="h-3.5 w-3.5 rotate-135" />
            <span className="hidden sm:inline">Leave</span>
          </button>
        </div>
      </header>

      {isInstructor && onStartSession ? (
        <section
          aria-label="Workshop preparation"
          className="bg-video-panel flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3 text-white"
        >
          <div>
            <p className="text-sm font-medium">Check your camera and microphone</p>
            <p className="text-xs text-white/80">
              The workshop has not started. Start when you are ready for attendees.
            </p>
            {startSessionError ? (
              <p role="alert" className="mt-2 text-sm text-red-200">
                {startSessionError}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            className="text-brand-dark rounded-lg bg-white px-4 py-2 text-sm font-medium disabled:opacity-50"
            disabled={!isReady || isStartingSession}
            onClick={async () => {
              setIsStartingSession(true);
              setStartSessionError("");
              try {
                await onStartSession();
                const starter = localParticipant?.userId || user?.id;
                if (teaching && !presenterUserId && starter) {
                  // The server made whoever started the presenter. Tell any helpers already here.
                  setPresenterUserId(starter);
                  callObject?.sendAppMessage(
                    {
                      type: "display-mode",
                      mode: communityMode ? "gallery" : "presenter",
                      presenterUserId: starter,
                    },
                    "*"
                  );
                }
              } catch (error) {
                setStartSessionError(
                  error instanceof Error
                    ? error.message
                    : "Unable to start workshop. Please try again."
                );
              } finally {
                setIsStartingSession(false);
              }
            }}
          >
            {isStartingSession ? "Starting…" : "Start workshop"}
          </button>
        </section>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden p-3">
          {moderationNotice ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-lg bg-amber-300/15 px-3 py-2 text-sm text-amber-100"
            >
              <span>{moderationNotice}</span>
              <button
                type="button"
                className="rounded border border-current px-2 py-1"
                onClick={() => setModerationNotice("")}
              >
                Dismiss
              </button>
            </div>
          ) : null}
          {teaching && isInstructor && isReady && isMuted && isPresenter ? (
            <div className="flex items-center justify-between gap-3 rounded-lg bg-amber-300/15 px-3 py-2 text-sm text-amber-100">
              <span>Your microphone is off, so nobody can hear you.</span>
              <button
                type="button"
                className="rounded border border-current px-2 py-1"
                onClick={() => void toggleLocalAudio()}
              >
                Unmute now
              </button>
            </div>
          ) : null}
          {isInstructor && teaching && isReady && recordingNotice ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-lg bg-amber-300/15 px-3 py-2 text-sm text-amber-100"
            >
              <span>
                {recordingNotice === "started"
                  ? "Recording has started. Tell everyone that if they speak, their voice will be in the replay."
                  : "This workshop isn’t being recorded."}
              </span>
              <button
                type="button"
                className="shrink-0 rounded border border-current px-2 py-1"
                onClick={async () => {
                  const failed = recordingNotice === "failed";
                  setRecordingNotice("");
                  if (!failed) return;
                  try {
                    await onStartRecording?.();
                    setIsRecording(true);
                  } catch {
                    setRecordingNotice("failed");
                  }
                }}
              >
                {recordingNotice === "started" ? "Done" : "Start recording again"}
              </button>
            </div>
          ) : null}
          {hostsCaptions && sessionStarted && captionsFailed && isReady ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-lg bg-amber-300/15 px-3 py-2 text-sm text-amber-100"
            >
              <span>Live captions have stopped.</span>
              <button
                type="button"
                className="rounded border border-current px-2 py-1"
                onClick={() => {
                  setCaptionsFailed(false);
                  void startCaptions();
                }}
              >
                Start captions again
              </button>
            </div>
          ) : null}
          {connectionNotice && isReady ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-lg bg-amber-300/15 px-3 py-2 text-sm text-amber-100"
            >
              <span>{connectionNotice}</span>
              <button
                type="button"
                className="rounded border border-current px-2 py-1"
                onClick={() => setConnectionNotice("")}
              >
                Dismiss
              </button>
            </div>
          ) : null}
          {raisedHands.length > 0 ? (
            <div
              role="status"
              className="rounded-lg bg-amber-300/15 px-3 py-2 text-sm text-amber-100"
            >
              <Hand className="mr-2 inline h-4 w-4" aria-hidden="true" />
              Hand raised: {raisedHands.map((item) => item.name).join(", ")}
            </div>
          ) : null}
          {reaction ? (
            <div
              aria-live="polite"
              className="pointer-events-none absolute inset-x-0 top-20 z-20 text-center text-5xl"
            >
              {reaction}
            </div>
          ) : null}

          {!isReady ? (
            <div
              role="status"
              aria-live="polite"
              aria-busy="true"
              className="bg-video-panel flex flex-1 items-center justify-center rounded-lg border border-white/5 text-sm text-white/60"
            >
              {isAutoRetrying
                ? `${statusText} Attempt ${joinAttempt + 1} of ${MAX_ROOM_JOIN_RETRIES + 1}.`
                : statusText}
            </div>
          ) : isInstructor ? (
            <InstructorView
              instructor={showSelfView ? localParticipant || instructorParticipant : null}
              raisedHands={raisedHands}
              participants={otherParticipants}
              communityMode={communityMode}
              screenSharer={screenSharer}
              onVisibleChange={setVisibleTiles}
              peoplePerPage={peoplePerPage}
              onMute={(participant) =>
                void broadcastModeration("mute", participant.id, participant.userId)
              }
              onRemove={(participant) =>
                void broadcastModeration("remove", participant.id, participant.userId)
              }
              presenterUserId={presenterUserId}
              onMakePresenter={
                teaching ? (participant) => void makePresenter(participant.userId) : undefined
              }
            />
          ) : (
            <ParticipantView
              instructor={instructorParticipant}
              selfParticipant={localParticipant || null}
              participants={otherParticipants}
              showSelfView={showSelfView}
              communityMode={communityMode}
              screenSharer={screenSharer}
              onVisibleChange={setVisibleTiles}
              peoplePerPage={peoplePerPage}
            />
          )}

          {isReady && teaching?.captions && showCaptions && sessionStarted ? (
            <LiveCaptions lines={captionLines} available={!captionsFailed} />
          ) : null}

          {/* Separate from the tiles, so people on other gallery pages are still heard. */}
          <div className="hidden">
            {participants
              .filter((participant) => !participant.isLocal && participant.audioTrack)
              .map((participant) => (
                <ParticipantAudio
                  key={participant.id}
                  participant={participant}
                  speakerId={speakerId}
                />
              ))}
            {screenSharer?.screenAudioTrack ? (
              <ParticipantAudio
                participant={{ ...screenSharer, audioTrack: screenSharer.screenAudioTrack }}
                speakerId={speakerId}
              />
            ) : null}
          </div>
        </div>

        {showChat && (chatEnabled || isInstructor || teaching) ? (
          <div className="bg-video-panel absolute inset-y-0 right-0 z-30 flex w-72 max-w-full shrink-0 flex-col overflow-hidden sm:relative sm:inset-auto lg:w-80">
            {teaching ? null : visibilityControls}
            {teaching ? (
              teachingPanel
            ) : chatEnabled ? (
              <ChatPanel
                messages={chatMessages}
                onClose={() => setShowChat(false)}
                onSendMessage={(text) => sendChatMessage(text)}
                onSendAnnouncement={
                  isInstructor && chatEndpoint
                    ? (text) => sendChatMessage(text, "announcement")
                    : undefined
                }
              />
            ) : (
              <button onClick={() => setShowChat(false)}>Close settings</button>
            )}
          </div>
        ) : null}
      </div>

      <footer className="bg-video-backdrop/90 flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-white/5 px-4 py-3 sm:gap-3">
        {isFullscreen && (
          <ControlButton
            active={false}
            onClick={() => void leaveRoom(callObject, false, "left")}
            icon={Phone}
            label="Leave"
            danger
          />
        )}
        <ControlButton
          active={!isMuted}
          onClick={() => void toggleLocalAudio()}
          icon={isMuted ? MicOff : Mic}
          label={canSpeak ? (isMuted ? "Unmute" : "Mute") : "Microphone off"}
          danger={isMuted}
        />
        <ControlButton
          active={raisedHands.some(
            (item) => item.userId === (localParticipant?.userId || user?.id)
          )}
          onClick={() => void toggleRaisedHand()}
          icon={Hand}
          label={
            raisedHands.some((item) => item.userId === (localParticipant?.userId || user?.id))
              ? "Lower hand"
              : "Raise hand"
          }
        />
        <ControlButton
          active={Boolean(reaction)}
          onClick={() => void sendReaction()}
          icon={ClapIcon}
          label="Clap"
        />
        {isInstructor && callObject?.startScreenShare ? (
          <ControlButton
            active={isScreenSharing}
            onClick={() => void toggleScreenShare()}
            icon={MonitorUp}
            label={isScreenSharing ? "Stop sharing" : "Share screen"}
          />
        ) : null}
        <ControlButton
          active={isCameraOn}
          onClick={() => void toggleLocalVideo()}
          icon={isCameraOn ? Video : VideoOff}
          label={isCameraOn ? "Stop video" : "Start video"}
          danger={!isCameraOn}
        />
        <ControlButton
          active={showSelfView}
          onClick={() => setShowSelfView((value) => !value)}
          icon={Users}
          label={showSelfView ? "Hide self" : "Show self"}
        />
        <ControlButton
          active={isFullscreen}
          onClick={toggleFullscreen}
          icon={isFullscreen ? Minimize : Maximize}
          label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
        />
        {teaching?.captions ? (
          <ControlButton
            active={showCaptions}
            onClick={() => setShowCaptions((value) => !value)}
            icon={Captions}
            label={showCaptions ? "Hide captions" : "Show captions"}
          />
        ) : null}
        {teaching && !isInstructor && teaching.questions ? (
          <ControlButton
            active={showChat && panelTab === "questions"}
            onClick={() => {
              setShowChat(!(showChat && panelTab === "questions"));
              setPanelTab("questions");
            }}
            icon={CircleHelp}
            label="Questions"
          />
        ) : null}
        {teaching && isInstructor ? (
          <ControlButton
            active={showChat}
            onClick={() => setShowChat((value) => !value)}
            icon={MessageSquare}
            label={showChat ? "Hide panel" : "Show panel"}
          />
        ) : teaching?.chat ? (
          <ControlButton
            active={showChat && panelTab === "chat"}
            onClick={() => {
              setShowChat(!(showChat && panelTab === "chat"));
              setPanelTab("chat");
            }}
            icon={MessageSquare}
            label="Chat"
          />
        ) : null}
        {chatEnabled && !teaching ? (
          <ControlButton
            active={showChat}
            onClick={() => setShowChat((value) => !value)}
            icon={MessageSquare}
            label={showChat ? "Hide chat" : "Show chat"}
          />
        ) : null}
        <ControlButton
          active={showDeviceSelector}
          onClick={() => setShowDeviceSelector((value) => !value)}
          icon={Settings}
          label="Devices"
        />
        {isInstructor && onEndSession ? (
          <button
            type="button"
            onClick={() => void endSession()}
            disabled={isEnding}
            aria-label="End workshop for everyone"
            className="rounded-lg bg-red-500/20 px-3 py-2 text-xs text-red-300 transition-colors hover:bg-red-500/30 disabled:opacity-50"
          >
            {isEnding ? "Ending..." : mode === "retreat" ? "End workshop" : "End class"}
          </button>
        ) : null}
        {isInstructor && onStartRecording && onStopRecording ? (
          <button
            type="button"
            onClick={async () => {
              try {
                stoppingRecordingRef.current = isRecording;
                if (isRecording) await onStopRecording();
                else await onStartRecording();
                setIsRecording(!isRecording);
                setRecordingNotice("");
                setStatusText(isRecording ? "Recording stopped" : "Recording started");
              } catch (recordingError) {
                setStatusText(
                  recordingError instanceof Error
                    ? recordingError.message
                    : "Unable to update recording"
                );
              }
            }}
            aria-pressed={isRecording}
            aria-label={isRecording ? "Stop workshop recording" : "Start workshop recording"}
            className="rounded-lg bg-white/10 px-3 py-2 text-xs text-white hover:bg-white/15"
          >
            {isRecording ? "Stop recording" : "Record"}
          </button>
        ) : null}
      </footer>

      {showDeviceSelector ? (
        <DeviceSelector
          onClose={() => setShowDeviceSelector(false)}
          onApply={applyDeviceSettings}
        />
      ) : null}
    </div>
  );
}

function ClapIcon({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={className}>
      👏
    </span>
  );
}

function ControlButton({
  active,
  onClick,
  icon: Icon,
  label,
  danger,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      type="button"
      aria-label={label}
      aria-pressed={active}
      className={`flex flex-col items-center gap-1 rounded-lg p-2 transition-colors sm:px-3 sm:py-2 ${
        danger
          ? "bg-red-500/20 text-red-400 hover:bg-red-500/30"
          : active
            ? "bg-white/10 text-white hover:bg-white/15"
            : "bg-white/5 text-white/50 hover:bg-white/10"
      }`}
      title={label}
    >
      <Icon className="h-5 w-5" />
      <span className="text-micro hidden sm:block">{label}</span>
    </button>
  );
}

export function InstructorView({
  raisedHands = [],
  instructor,
  participants,
  onMute,
  onRemove,
  onVisibleChange,
  peoplePerPage,
  screenSharer = null,
  presenterUserId = null,
  onMakePresenter,
}: {
  raisedHands?: Array<{ userId: string; name: string }>;
  instructor: ParticipantTileModel | null;
  participants: ParticipantTileModel[];
  communityMode: boolean;
  onMute: (participant: ParticipantTileModel) => void;
  onRemove: (participant: ParticipantTileModel) => void;
  onVisibleChange?: (visible: VisibleTiles) => void;
  peoplePerPage?: number | null;
  screenSharer?: ParticipantTileModel | null;
  presenterUserId?: string | null;
  onMakePresenter?: (participant: ParticipantTileModel) => void;
}) {
  const presenterButton = (participant: ParticipantTileModel) =>
    onMakePresenter && participant.userId !== presenterUserId ? (
      <button
        type="button"
        onClick={() => onMakePresenter(participant)}
        className="rounded-full bg-black/60 p-1.5 text-white transition-colors hover:bg-black"
        title={`Make ${participant.name} the presenter`}
        aria-label={`Make ${participant.name} the presenter`}
      >
        <Presentation className="h-3 w-3" />
      </button>
    ) : null;
  const people = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
      {instructor ? (
        <div className="w-40 shrink-0 self-end sm:w-48">
          <ParticipantTile
            participant={instructor}
            size="sm"
            isLocal
            actionSlot={presenterButton(instructor)}
          />
        </div>
      ) : null}
      <ResponsiveGallery
        participantIds={participants.map((participant) => participant.id)}
        onVisibleChange={onVisibleChange}
        peoplePerPage={peoplePerPage}
      >
        {participants.map((participant) => (
          <ParticipantTile
            key={participant.id}
            participant={participant}
            size="sm"
            actionSlot={
              <div className="flex gap-2">
                {raisedHands.some((hand) => hand.userId === participant.userId) ? (
                  <span
                    role="img"
                    aria-label="Hand raised"
                    className="rounded-full bg-amber-200 p-1.5 text-black"
                  >
                    <Hand className="h-3 w-3" />
                  </span>
                ) : null}
                {participant.isInstructor ? (
                  presenterButton(participant)
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onMute(participant)}
                      className="rounded-full bg-black/40 p-1.5 text-white transition-colors hover:bg-red-500/50"
                      title={`Mute ${participant.name}`}
                      aria-label={`Mute ${participant.name}`}
                    >
                      <VolumeX className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemove(participant)}
                      className="rounded-full bg-black/40 p-1.5 text-white transition-colors hover:bg-red-500/50"
                      title={`Remove ${participant.name}`}
                      aria-label={`Remove ${participant.name}`}
                    >
                      <Phone className="h-3 w-3 rotate-135" />
                    </button>
                  </>
                )}
              </div>
            }
          />
        ))}
      </ResponsiveGallery>
      {participants.length === 0 && <p role="status">Waiting for participants…</p>}
    </div>
  );
  return screenSharer ? (
    <ScreenShareStage sharer={screenSharer}>{people}</ScreenShareStage>
  ) : (
    people
  );
}

/** The shared screen takes the main area, with people beside it, or below it on a phone. */
function ScreenShareStage({
  sharer,
  children,
}: {
  sharer: ParticipantTileModel;
  children: ReactNode;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const element = videoRef.current;
    attachTrack(element, sharer.screenVideoTrack || null, true);
    return () => {
      if (element) element.srcObject = null;
    };
  }, [sharer.screenVideoTrack]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 lg:flex-row">
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        aria-label={`${sharer.name}’s shared screen`}
        className="bg-video-canvas aspect-video max-h-[60%] w-full shrink-0 rounded-lg object-contain lg:aspect-auto lg:h-full lg:max-h-none lg:w-auto lg:min-w-0 lg:flex-1 lg:shrink"
      />
      <div className="flex min-h-0 flex-1 flex-col lg:w-60 lg:flex-none">{children}</div>
    </div>
  );
}

export function ParticipantView({
  instructor,
  selfParticipant: localParticipant,
  participants,
  showSelfView,
  communityMode,
  onVisibleChange,
  peoplePerPage,
  screenSharer = null,
}: {
  instructor: ParticipantTileModel | null;
  selfParticipant: ParticipantTileModel | null;
  participants: ParticipantTileModel[];
  showSelfView: boolean;
  communityMode: boolean;
  onVisibleChange?: (visible: VisibleTiles) => void;
  peoplePerPage?: number | null;
  screenSharer?: ParticipantTileModel | null;
}) {
  if (!instructor)
    return (
      <div className="flex flex-1 flex-col gap-4">
        <div
          role="status"
          className="bg-video-panel flex min-h-80 flex-1 flex-col items-center justify-center rounded-xl p-6 text-center"
        >
          <h2 className="text-xl text-white">Waiting for the instructor</h2>
          <p className="mt-3 max-w-md text-sm text-white/80">
            You’re in the right place. The session will appear here when your instructor joins.
          </p>
        </div>
        {showSelfView && localParticipant ? (
          <div className="w-40">
            <ParticipantTile participant={localParticipant} size="pip" isLocal />
          </div>
        ) : null}
      </div>
    );
  if (screenSharer)
    return (
      <ScreenShareStage sharer={screenSharer}>
        <CommunityView
          instructor={instructor}
          selfParticipant={showSelfView ? localParticipant : null}
          participants={communityMode ? participants : []}
          onVisibleChange={onVisibleChange}
          peoplePerPage={peoplePerPage}
        />
      </ScreenShareStage>
    );
  return communityMode ? (
    <CommunityView
      instructor={instructor}
      selfParticipant={showSelfView ? localParticipant : null}
      participants={participants}
      onVisibleChange={onVisibleChange}
      peoplePerPage={peoplePerPage}
    />
  ) : (
    <FocusView
      instructor={instructor}
      selfParticipant={localParticipant}
      participantCount={participants.length}
      showSelfView={showSelfView}
    />
  );
}

function CommunityView({
  instructor,
  selfParticipant,
  participants,
  onVisibleChange,
  peoplePerPage,
}: {
  instructor: ParticipantTileModel | null;
  selfParticipant: ParticipantTileModel | null;
  participants: ParticipantTileModel[];
  onVisibleChange?: (visible: VisibleTiles) => void;
  peoplePerPage?: number | null;
}) {
  const galleryParticipants = [instructor, selfParticipant, ...participants].filter(
    (participant): participant is ParticipantTileModel => Boolean(participant)
  );
  return (
    <ResponsiveGallery
      participantIds={galleryParticipants.map((participant) => participant.id)}
      onVisibleChange={onVisibleChange}
      peoplePerPage={peoplePerPage}
    >
      {galleryParticipants.map((participant) => (
        <ParticipantTile
          key={participant.id}
          participant={participant}
          size="sm"
          isLocal={participant.isLocal}
        />
      ))}
    </ResponsiveGallery>
  );
}

function FocusView({
  instructor,
  selfParticipant,
  participantCount,
  showSelfView,
}: {
  instructor: ParticipantTileModel | null;
  selfParticipant: ParticipantTileModel | null;
  participantCount: number;
  showSelfView: boolean;
}) {
  return (
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <ParticipantTile participant={instructor} size="lg" fill />
      <div className="absolute top-3 right-3 flex items-center gap-1.5 rounded-full bg-black/40 px-2.5 py-1.5 text-xs text-white/60">
        <Users className="h-3 w-3" />
        <span>{participantCount} others listening</span>
      </div>
      {showSelfView && selfParticipant ? (
        <div className="absolute right-4 bottom-4 w-40">
          <ParticipantTile participant={selfParticipant} size="pip" isLocal />
        </div>
      ) : null}
    </div>
  );
}

function ParticipantTile({
  participant,
  size = "md",
  isLocal = false,
  actionSlot,
  fill = false,
}: {
  participant: ParticipantTileModel | null;
  size?: "lg" | "md" | "sm" | "pip";
  isLocal?: boolean;
  actionSlot?: ReactNode;
  fill?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const sizeClasses = {
    lg: "aspect-video",
    md: "aspect-video",
    sm: "aspect-video",
    pip: "aspect-video",
  };

  useEffect(() => {
    const videoElement = videoRef.current;
    attachTrack(videoElement, participant?.videoTrack || null, isLocal);
    return () => {
      if (videoElement) {
        videoElement.srcObject = null;
      }
    };
    // Daily's persistent track can exist before it becomes playable. The video
    // element mounts only when the camera is playable, so attach again then (and
    // after a camera off/on toggle), even if the track object has not changed.
  }, [isLocal, participant?.videoTrack, participant?.isCameraOn]);

  if (!participant) {
    return (
      <div
        className={`bg-video-panel flex items-center justify-center rounded-lg border border-white/5 ${sizeClasses[size]}`}
      >
        <span className="text-sm text-white/40">No video yet</span>
      </div>
    );
  }

  const hasVideo = Boolean(participant.videoTrack && participant.isCameraOn);

  return (
    <div
      className={`bg-video-surface relative overflow-hidden rounded-lg ${fill ? "h-full w-full" : sizeClasses[size]}`}
    >
      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className="absolute inset-0 h-full w-full object-contain"
        />
      ) : (
        <div className="from-brand-accent/25 to-video-panel flex h-full items-center justify-center bg-linear-to-br">
          <div className="bg-brand-accent/40 flex h-20 w-20 items-center justify-center rounded-full text-2xl text-white">
            {participant.initials}
          </div>
        </div>
      )}
      <div className="absolute inset-x-0 bottom-0 bg-linear-to-t from-black/70 to-transparent p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            {participant.isMuted ? <MicOff className="h-3 w-3 text-red-300" /> : null}
            <span className="truncate text-xs text-white/90">
              {participant.name}
              {isLocal ? " (You)" : ""}
            </span>
          </div>
          {participant.isInstructor ? (
            <Badge className="bg-brand-accent/80 text-white">Instructor</Badge>
          ) : null}
        </div>
      </div>
      {actionSlot ? <div className="absolute top-3 right-3">{actionSlot}</div> : null}
    </div>
  );
}

function ParticipantAudio({
  participant,
  speakerId,
}: {
  participant: ParticipantTileModel;
  speakerId: string;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    const audioElement = audioRef.current;
    attachTrack(audioElement, participant.audioTrack, false);
    return () => {
      if (audioElement) {
        audioElement.srcObject = null;
      }
    };
  }, [participant.audioTrack]);

  useEffect(() => {
    const element = audioRef.current;
    // Some browsers cannot choose a speaker; they keep the system default.
    if (element && "setSinkId" in element) void element.setSinkId(speakerId).catch(() => undefined);
  }, [speakerId]);

  return <audio ref={audioRef} autoPlay playsInline />;
}

function toParticipantModel(participant: DailyParticipant): ParticipantTileModel {
  const name = participant.user_name || (participant.local ? "You" : "Participant");
  return {
    id: participant.session_id,
    userId: participant.user_id || participant.session_id,
    name,
    initials: buildInitials(name),
    isLocal: Boolean(participant.local),
    isInstructor: Boolean(participant.owner),
    isMuted: participant.tracks?.audio?.state !== "playable",
    isCameraOn: participant.tracks?.video?.state === "playable",
    audioTrack: participant.local ? null : participant.tracks?.audio?.persistentTrack || null,
    videoTrack: participant.tracks?.video?.persistentTrack || null,
    isSharingScreen:
      Boolean(participant.owner) &&
      Boolean(participant.tracks?.screenVideo) &&
      participant.tracks.screenVideo.state !== "off",
    screenVideoTrack:
      participant.owner && participant.tracks?.screenVideo?.state === "playable"
        ? participant.tracks.screenVideo.persistentTrack || null
        : null,
    screenAudioTrack:
      participant.owner && participant.tracks?.screenAudio?.state === "playable"
        ? participant.tracks.screenAudio.persistentTrack || null
        : null,
  };
}

function buildInitials(name: string) {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "YO";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] || ""}${parts[1][0] || ""}`.toUpperCase();
}
