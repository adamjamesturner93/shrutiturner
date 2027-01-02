import { VOICE_RECORDING_NOTICE } from "@/lib/retreats/educational-settings";
import { useState } from "react";
import {
  AlertCircle,
  Mic,
  MicOff,
  Video,
  VideoOff,
  Settings,
  ArrowRight,
  Clock,
  Users,
} from "lucide-react";
import { Button } from "../ui/button";
import { DeviceSelector } from "./device-selector";
import { LocalMediaPreview } from "./local-media-preview";
import type { RoomMode } from "./video-room";

interface PreJoinLobbyProps {
  className: string;
  classTime: string;
  classDuration: string;
  classLevel: string;
  instructor: string;
  equipment: string[];
  registeredCount: number;
  maxSpaces: number;
  mode: RoomMode;
  defaultMicMuted?: boolean;
  defaultCameraOff?: boolean;
  isRecorded?: boolean;
  /** Educational workshops record everyone's voice, and must say so. */
  recordsVoices?: boolean;
  takesQuestions?: boolean;
  chatEnabled?: boolean;
  /** Everyone starts muted, so there is no microphone choice to make here. */
  joinsMuted?: boolean;
  /** False for a talk, where exercise equipment and safety advice would confuse. */
  includesExercise?: boolean;
  onJoin: (settings: { isMuted: boolean; isCameraOn: boolean }) => void;
  onBack: () => void;
}

export function PreJoinLobby({
  className: classTitle,
  classTime,
  classDuration,
  instructor,
  equipment,
  registeredCount,
  maxSpaces,
  defaultMicMuted = false,
  defaultCameraOff = false,
  isRecorded = false,
  recordsVoices = false,
  takesQuestions = false,
  chatEnabled = true,
  joinsMuted = false,
  includesExercise = true,
  onJoin,
  onBack,
}: PreJoinLobbyProps) {
  const [isMuted, setIsMuted] = useState(defaultMicMuted || joinsMuted);
  const [isCameraOn, setIsCameraOn] = useState(!defaultCameraOff);
  const [showDeviceSelector, setShowDeviceSelector] = useState(false);

  return (
    <main className="bg-video-backdrop fixed inset-0 z-100 overflow-y-auto p-4 text-white">
      <div className="mx-auto flex min-h-full w-full max-w-3xl items-center py-4">
        <div className="w-full">
          {/* Header */}
          <div className="mb-8 text-center">
            <h1 className="text-2xl text-white">{classTitle}</h1>
            <div className="mt-2 flex items-center justify-center gap-4 text-sm text-white/50">
              <span className="flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" />
                {classTime} · {classDuration}
              </span>
              <span>{instructor}</span>
              <span className="flex items-center gap-1">
                <Users className="h-3.5 w-3.5" />
                {registeredCount}/{maxSpaces}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
            {/* Self preview */}
            <div className="space-y-4">
              <LocalMediaPreview
                cameraEnabled={isCameraOn}
                micEnabled={!isMuted}
                className="aspect-video rounded-xl"
              />

              {/* Quick controls */}
              <div className="flex items-center justify-center gap-3">
                {joinsMuted ? null : (
                  <button
                    type="button"
                    onClick={() => setIsMuted(!isMuted)}
                    className={`rounded-full p-3 transition-colors ${
                      isMuted
                        ? "bg-red-500/20 text-red-400"
                        : "bg-white/10 text-white hover:bg-white/15"
                    }`}
                    aria-label={isMuted ? "Turn microphone on" : "Turn microphone off"}
                    aria-pressed={!isMuted}
                  >
                    {isMuted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsCameraOn(!isCameraOn)}
                  className={`rounded-full p-3 transition-colors ${
                    !isCameraOn
                      ? "bg-red-500/20 text-red-400"
                      : "bg-white/10 text-white hover:bg-white/15"
                  }`}
                  aria-label={isCameraOn ? "Turn camera off" : "Turn camera on"}
                  aria-pressed={isCameraOn}
                >
                  {isCameraOn ? <Video className="h-5 w-5" /> : <VideoOff className="h-5 w-5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setShowDeviceSelector(true)}
                  className="rounded-full bg-white/10 p-3 text-white transition-colors hover:bg-white/15"
                  aria-label="Choose microphone, camera and speaker devices"
                >
                  <Settings className="h-5 w-5" />
                </button>
              </div>
              {joinsMuted ? (
                <p className="text-center text-sm text-white/80">
                  You’ll join with your microphone off. Your camera is up to you.
                </p>
              ) : null}
            </div>

            {/* Class info & join */}
            <div className="flex flex-col justify-center space-y-6">
              {/* Equipment reminder */}
              {includesExercise ? (
                <div className="rounded-lg bg-white/5 p-4">
                  <p className="mb-2 text-xs tracking-wider text-white/50 uppercase">
                    Equipment needed
                  </p>
                  <ul className="space-y-1">
                    {equipment.slice(0, 4).map((item) => (
                      <li key={item} className="flex items-start gap-2 text-sm text-white/70">
                        <span className="text-brand-accent-light mt-1">·</span>
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              <div className="space-y-3 rounded-lg bg-white/5 p-4 text-sm text-white/75 empty:hidden">
                {includesExercise ? (
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                    <div>
                      <p className="text-white">Safety reminder</p>
                      <p className="mt-1 text-white/60">
                        Work within your limits, stop if pain increases and make sure your space and
                        equipment feel safe before class starts.
                      </p>
                    </div>
                  </div>
                ) : null}

                {isRecorded ? (
                  <div className="rounded-md border border-amber-300/25 bg-amber-300/10 p-3 text-white/80">
                    {recordsVoices ? (
                      <>
                        <p className="text-white">{VOICE_RECORDING_NOTICE}</p>
                        <p className="mt-1">
                          If you’d rather not be recorded, stay muted
                          {takesQuestions ? " and send your question privately instead" : ""}.
                          {chatEnabled
                            ? " Public chat may be shown with the replay, without names."
                            : ""}
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-white">This session is recorded.</p>
                        <p className="mt-1 text-white/60">
                          The instructor is intentionally recorded. Participants are not intended to
                          be recorded, but incidental capture can happen if you unmute, turn on
                          camera, or use chat.
                        </p>
                      </>
                    )}
                    <p className="mt-2 text-white/60">
                      Chat: {chatEnabled ? "Enabled." : "Disabled."}
                    </p>
                  </div>
                ) : null}
              </div>

              {/* Actions */}
              <div className="space-y-3">
                <Button
                  onClick={() => onJoin({ isMuted, isCameraOn })}
                  className="bg-brand-accent hover:bg-brand-accent/90 h-12 w-full text-white"
                >
                  Join workshop
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
                <button
                  type="button"
                  onClick={onBack}
                  className="w-full py-2 text-sm text-white/70 transition-colors hover:text-white"
                >
                  Go back
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Device selector */}
      {showDeviceSelector && <DeviceSelector onClose={() => setShowDeviceSelector(false)} />}
    </main>
  );
}
