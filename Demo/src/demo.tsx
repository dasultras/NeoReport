import type { Caption } from "@remotion/captions";
import {
  AbsoluteFill,
  Audio,
  Freeze,
  Img,
  OffthreadVideo,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { SoftBlurIn } from "@/components/remocn/soft-blur-in";

type Clip = {
  src: string;
  from: number;
  start: number;
  length: number;
};

type Scene = {
  title: string;
  lead: string | null;
  from: number;
  length: number;
  clips: Clip[];
};

export type Cut = {
  id: string;
  slug: string;
  length: number;
  scenes: Scene[];
  voices: { src: string; from: number; length: number }[];
  captions: Caption[];
};

const color = {
  background: "#151221",
  text: "#faf9ff",
  muted: "#c3b9d1",
  border: "#453750",
};

const font = "Liberation Sans, Arial, sans-serif";

function EndOrChapterCard({ title, lead }: Pick<Scene, "title" | "lead">) {
  return (
    <AbsoluteFill
      style={{
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Img src={staticFile("neoreport.svg")} style={{ width: 76, height: 76, position: "absolute", top: 302 }} />
      <AbsoluteFill style={{ top: 400, bottom: "unset", height: 116 }}>
        <SoftBlurIn text={title} fontSize={90} fontWeight={700} color={color.text} />
      </AbsoluteFill>
      <div
        style={{
          fontSize: 41,
          position: "absolute",
          top: 550,
          color: color.muted,
          textAlign: "center",
        }}
      >
        {lead}
      </div>
    </AbsoluteFill>
  );
}

function Capture({ clips, length }: Pick<Scene, "clips" | "length">) {
  return (
    <div
      style={{
        position: "absolute",
        top: 52,
        left: 80,
        right: 80,
        height: 856,
        overflow: "hidden",
        border: `1px solid ${color.border}`,
        borderRadius: 22,
        background: "#fff",
      }}
    >
      {clips.map((clip, index) => {
        const { from } = clip;
        const remaining = length - from;
        if (remaining <= 0) return null;
        const footage = Math.min(clip.length, remaining);
        const isLast = index === clips.length - 1 || footage === remaining;
        const showResult = clip.src.endsWith("/store.mp4") && clip.start >= 150;
        const video = (
          <OffthreadVideo
            muted
            src={staticFile(clip.src)}
            trimBefore={clip.start}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              objectPosition: "center top",
              scale: showResult ? 1.2 : 1,
              transformOrigin: "center top",
            }}
          />
        );
        return (
          <Sequence key={`${clip.src}-${clip.start}`} from={from} durationInFrames={isLast ? remaining : footage}>
            {isLast && remaining > footage ? (
              <>
                <Sequence durationInFrames={footage}>{video}</Sequence>
                <Sequence from={footage} durationInFrames={remaining - footage}>
                  <Freeze frame={footage - 1}>{video}</Freeze>
                </Sequence>
              </>
            ) : (
              video
            )}
          </Sequence>
        );
      })}
    </div>
  );
}

function Subtitles({ captions }: { captions: Caption[] }) {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const timeMs = (frame * 1000) / fps;
  const caption = captions.find((line) => timeMs >= line.startMs && timeMs < line.endMs);
  if (!caption) return null;
  return (
    <div
      lang="de"
      style={{
        position: "absolute",
        top: 922,
        left: 100,
        right: 100,
        textAlign: "center",
        lineHeight: 1.15,
        fontWeight: 600,
        fontSize: 46,
        textWrap: "balance",
      }}
    >
      {caption.text}
    </div>
  );
}

export function Demo({ cut }: { cut: Cut }) {
  return (
    <AbsoluteFill
      style={
        {
          fontFamily: font,
          backgroundColor: color.background,
          color: color.text,
          "--font-geist-sans": font,
        } as React.CSSProperties
      }
    >
      {cut.scenes.map(({ title, lead, clips, from, length }) => (
        <Sequence key={from} name={title} from={from} durationInFrames={length}>
          {clips.length ? <Capture clips={clips} length={length} /> : <EndOrChapterCard title={title} lead={lead} />}
        </Sequence>
      ))}
      {cut.voices.map(({ src, from, length }) => (
        <Sequence key={src} name="Voiceover" from={from} durationInFrames={length}>
          <Audio src={staticFile(src)} />
        </Sequence>
      ))}
      <Subtitles captions={cut.captions} />
    </AbsoluteFill>
  );
}
