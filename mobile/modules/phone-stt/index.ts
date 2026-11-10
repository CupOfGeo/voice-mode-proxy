/** On-device speech recognition (iOS 26 SpeechAnalyzer), prototype for #7. Null in a dev
 *  client built before this module existed, so the JS still runs there. */
import { NativeModule, requireOptionalNativeModule } from "expo";

export interface Phrase {
  text: string;
  isFinal: boolean;
  /** Mean word confidence 0..1, or -1 when the result carries none. */
  confidence: number;
}

declare class PhoneSttModule extends NativeModule<{
  onPhrase: (p: Phrase) => void;
  onError: (e: { message: string }) => void;
}> {
  isAvailable(): boolean;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export default requireOptionalNativeModule<PhoneSttModule>("PhoneStt");
