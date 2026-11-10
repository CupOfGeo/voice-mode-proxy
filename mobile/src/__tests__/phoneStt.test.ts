import { isEcho, judge, MIN_CONFIDENCE } from "../audio/phoneStt";

// jest hoists these above the import
jest.mock("../../modules/phone-stt", () => ({ __esModule: true, default: null }));
jest.mock("../socket", () => ({ clog: jest.fn(), send: jest.fn() }));
jest.mock("../store", () => ({ useStore: { getState: () => ({ rows: [] }) } }));
jest.mock("../audio/player", () => ({ isSpeaking: jest.fn(), playCue: jest.fn(), recentlySaid: [], msSinceSpeech: jest.fn() }));

const p = (text: string, isFinal = true, confidence = 0.9) => ({ text, isFinal, confidence });

describe("judge", () => {
  it("sends a confident final phrase", () => {
    expect(judge(p("open the models file"), false, [], 60000)).toBe("send");
    expect(judge(p("no confidence attached", true, -1), false, [], 60000)).toBe("send");
  });

  it("buzzes a low-confidence one", () => {
    expect(judge(p("mumble", true, MIN_CONFIDENCE - 0.01), false, [], 60000)).toBe("garbled");
  });

  it("ignores partials, blanks, and phrases heard partly over a reply", () => {
    expect(judge(p("open the", false), false, [], 60000)).toBe("ignore");
    expect(judge(p("  "), false, [], 60000)).toBe("ignore");
    expect(judge(p("open the models file"), true, [], 60000)).toBe("ignore");
  });
});

describe("isEcho", () => {
  const said = ["The logs show something nice. So the echo guard works, at least on the speaker."];
  it("catches a sentence of the reply heard back", () => {
    expect(isEcho(" So the echo guard works, at least on the speaker.", said, 60000)).toBe(true);
    expect(judge(p("So the echo guard works, at least on the speaker."), false, said, 60000)).toBe("ignore");
  });
  it("catches a tool line heard back", () => {
    expect(isEcho(" Running a command.", ["Running a command: show recent phone recognition"], 500)).toBe(true);
  });
  it("lets a short answer that reuses the question's words through, once the reply is done", () => {
    expect(isEcho("run the tests", ["Should I run the tests now?"], 10000)).toBe(false);
    expect(isEcho("run the tests", ["Should I run the tests now?"], 500)).toBe(true);
  });
  it("matches whole words only", () => {
    expect(isEcho("he tests now", ["Should I run the tests now?"], 500)).toBe(false);
  });
  it("lets your own words through", () => {
    expect(isEcho("it's also cutting me off way too quick", said, 500)).toBe(false);
    expect(isEcho("works", said, 500)).toBe(false); // too short to judge
  });
});
