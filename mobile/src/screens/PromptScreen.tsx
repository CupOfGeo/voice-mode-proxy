/**
 * Your notes for Claude: added after the server's built-in voice instructions (which ship with
 * updates and are not editable here). Saving stores them on the server for every later session; the SDK sets
 * the system prompt once per connect, so "save and restart" resumes the current session
 * in place to pick it up without losing the conversation.
 */
import React, { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { Button, Text, TextInput } from "react-native-paper";
import { useShallow } from "zustand/react/shallow";
import type { RootScreenProps } from "../navigation/types";
import { send } from "../socket";
import { useStore } from "../store";
import { palette } from "../theme";

export default function PromptScreen({ navigation }: RootScreenProps<"Prompt">) {
  const { settings, session, conn } = useStore(
    useShallow((s) => ({ settings: s.settings, session: s.session, conn: s.conn })),
  );
  const saved = settings?.values.voice_prompt;
  const fallback = settings?.defaults.voice_prompt;
  // Edits in progress; null shows the server's text, so a save (or a change from another
  // device) shows through once the draft is cleared.
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? saved ?? "";

  const clean = text.trim();
  const dirty = saved !== undefined && clean !== saved.trim();
  const isDefault = fallback !== undefined && clean === fallback.trim();
  const canRestart = !!session && conn !== "working";

  const save = () => {
    const ok = send({ type: "settings", values: { voice_prompt: clean } });
    if (ok) setDraft(null);
    return ok;
  };
  const saveAndRestart = () => {
    if ((!dirty || save()) && send({ type: "session_restart" })) navigation.popToTop();
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Text style={styles.hint}>
        Your own rules for Claude, such as how long replies should be or how you use the app. They are added after
        the built-in voice instructions, which come with server updates. Leave it empty to use only those. Saved notes
        apply to new sessions; restarting resumes the current one with them and keeps the conversation.
      </Text>
      <TextInput
        mode="outlined"
        multiline
        value={text}
        onChangeText={setDraft}
        editable={saved !== undefined}
        placeholder={saved === undefined ? "Connect to the server to load your notes." : undefined}
        autoCapitalize="sentences"
        style={styles.input}
        contentStyle={styles.inputText}
      />
      <View style={styles.buttons}>
        <Button mode="text" onPress={() => fallback !== undefined && setDraft(fallback)} disabled={isDefault || fallback === undefined}>
          Reset to default
        </Button>
        <Button mode="outlined" onPress={save} disabled={!dirty}>
          Save
        </Button>
      </View>
      <Button mode="contained" onPress={saveAndRestart} disabled={!canRestart}>
        {dirty ? "Save and restart session" : "Restart session with these notes"}
      </Button>
      {!canRestart && (
        <Text style={styles.hint}>
          {session ? "Wait for Claude to finish before restarting." : "No session to restart; the notes will be used by the next one."}
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { padding: 20, gap: 12, paddingBottom: 60 },
  hint: { color: palette.muted, fontSize: 13 },
  input: { minHeight: 280 },
  inputText: { fontSize: 15, lineHeight: 21 },
  buttons: { flexDirection: "row", justifyContent: "space-between", gap: 10 },
});
