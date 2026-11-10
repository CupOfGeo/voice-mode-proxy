/** One line of the transcript, styled like the .msg / .speak / .tool / .heard rules on the page. */
import React from "react";
import {
  Image,
  type ImageURISource,
  Modal,
  Pressable,
  ScrollView,
  type StyleProp,
  StyleSheet,
  TextInput,
  type TextStyle,
  View,
} from "react-native";
import { Text } from "react-native-paper";
import { mediaSource } from "../api";
import { playClip, stopSpeaking } from "../audio/player";
import { formatDetail } from "../permission";
import type { PermissionDetail } from "../protocol";
import type { Row } from "../reducer";
import { useStore } from "../store";
import { palette } from "../theme";

/** Message text you can select part of and copy, with links iOS finds itself.
 *  ponytail: a read-only TextInput because iOS Text selectable only copies the whole message;
 *  dataDetectorTypes is iOS-only, so Android gets selection but no tappable links. */
function Message({ text, style }: { text: string; style: StyleProp<TextStyle> }) {
  return (
    <TextInput
      value={text}
      editable={false}
      multiline
      scrollEnabled={false}
      dataDetectorTypes="link"
      style={[styles.message, style]}
    />
  );
}

function SpeakRow({ kind, text }: { kind: string; text: string }) {
  const tone =
    kind === "error"
      ? { backgroundColor: palette.errorBg, borderColor: palette.errorLine }
      : kind === "system"
        ? { backgroundColor: palette.panel2, borderColor: palette.line }
        : { backgroundColor: palette.speakBg, borderColor: palette.speakLine };
  return (
    <View style={[styles.speak, tone]}>
      <Text style={styles.kind}>{kind.toUpperCase()}</Text>
      <Message text={text} style={[styles.body, kind === "system" && { color: palette.muted }]} />
    </View>
  );
}

/** A tool line; tap it to see the command, the diff or whatever else it was given. */
function ToolRow({ text, detail }: { text: string; detail?: PermissionDetail }) {
  const [open, setOpen] = React.useState(false);
  const body = formatDetail(detail);
  if (!body) return <Text style={styles.tool}>{text}</Text>;
  return (
    <View style={styles.toolBlock}>
      <Pressable onPress={() => setOpen(!open)} hitSlop={8}>
        <Text style={styles.tool}>
          {open ? "▾ " : "▸ "}
          {text}
        </Text>
      </Pressable>
      {open && (
        <Text style={styles.detail} selectable>
          {body}
        </Text>
      )}
    </View>
  );
}

/** An audio file from `vmp send`: its name and length, and a button to replay or stop it. */
function ClipRow({ name, media, seconds }: { name: string; media: string; seconds: number }) {
  const playing = useStore((s) => s.playingClip === media);
  const length = `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
  return (
    <Pressable
      style={styles.clip}
      accessibilityRole="button"
      accessibilityLabel={`${playing ? "Stop" : "Play"} ${name}`}
      onPress={() => (playing ? stopSpeaking("clip stop") : void playClip(media))}
    >
      <Text style={styles.clipIcon}>{playing ? "■" : "▶"}</Text>
      <Text style={[styles.body, styles.clipName]} numberOfLines={1}>
        {name}
      </Text>
      <Text style={styles.kind}>{length}</Text>
    </Pressable>
  );
}

/** An image from `vmp send`: a thumbnail; tap for full size, pinch to zoom, tap to close. */
function ImageRow({ name, media }: { name: string; media: string }) {
  const [source, setSource] = React.useState<ImageURISource>();
  const [open, setOpen] = React.useState(false);
  React.useEffect(() => {
    void mediaSource(media).then(setSource);
  }, [media]);
  return (
    <View style={styles.imageRow}>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel={`Open ${name}`}>
        <Image source={source} style={styles.thumb} resizeMode="contain" />
      </Pressable>
      <Text style={styles.tool} numberOfLines={1}>
        {name}
      </Text>
      <Modal visible={open} animationType="fade" onRequestClose={() => setOpen(false)}>
        <ScrollView style={styles.full} contentContainerStyle={styles.fullInner} maximumZoomScale={5} centerContent>
          <Pressable style={styles.fullInner} onPress={() => setOpen(false)} accessibilityLabel="Close image">
            <Image source={source} style={styles.fullInner} resizeMode="contain" />
          </Pressable>
        </ScrollView>
      </Modal>
    </View>
  );
}

export default React.memo(function TranscriptRow({ row }: { row: Row }) {
  switch (row.kind) {
    case "user":
      return (
        <View style={[styles.bubble, styles.user]}>
          <Message text={row.text} style={styles.body} />
        </View>
      );
    case "assistant":
      return (
        <View style={[styles.bubble, styles.assistant]}>
          <Message text={row.text} style={[styles.body, styles.assistantText]} />
        </View>
      );
    case "speak":
      return <SpeakRow kind={row.speakKind} text={row.text} />;
    case "tool":
      return <ToolRow text={row.text} detail={row.detail} />;
    case "heard":
      return <Text style={styles.heard}>🎤 {row.text}</Text>;
    case "clip":
      return <ClipRow name={row.name} media={row.media} seconds={row.seconds} />;
    case "image":
      return <ImageRow name={row.name} media={row.media} />;
  }
});

const styles = StyleSheet.create({
  bubble: { maxWidth: "92%", paddingVertical: 9, paddingHorizontal: 12, borderRadius: 14 },
  user: { alignSelf: "flex-end", backgroundColor: palette.userBubble, borderBottomRightRadius: 4 },
  assistant: { alignSelf: "flex-start", backgroundColor: palette.panel2, borderBottomLeftRadius: 4 },
  assistantText: { color: "#c9cedb", fontSize: 15 },
  body: { color: palette.text, fontSize: 16, lineHeight: 22 },
  message: { padding: 0, margin: 0 },
  speak: { alignSelf: "stretch", borderWidth: 1, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12 },
  kind: { fontSize: 11, letterSpacing: 1, color: palette.muted, marginBottom: 3 },
  tool: { alignSelf: "flex-start", fontSize: 12, color: palette.muted, paddingHorizontal: 6 },
  toolBlock: { alignSelf: "stretch" },
  detail: {
    fontSize: 11,
    color: palette.text,
    fontFamily: "Menlo",
    backgroundColor: "#0f1218",
    borderRadius: 8,
    padding: 8,
    marginTop: 4,
  },
  heard: { alignSelf: "flex-end", fontSize: 12, color: palette.muted, paddingHorizontal: 6 },
  clip: {
    alignSelf: "stretch",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    backgroundColor: palette.speakBg,
    borderColor: palette.speakLine,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
  },
  clipIcon: { color: palette.text, fontSize: 18 },
  clipName: { flex: 1 },
  imageRow: { alignSelf: "flex-start", gap: 4, maxWidth: "92%" },
  thumb: { width: 220, height: 165, borderRadius: 10, backgroundColor: palette.panel2 },
  full: { flex: 1, backgroundColor: "#000" },
  fullInner: { flex: 1 },
});
