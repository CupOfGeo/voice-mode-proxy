import asyncio

from voice_mode_proxy.agent import AgentSession
from voice_mode_proxy.session_log import read_history


def test_chat_keeps_the_exact_url_that_speech_cleanup_changes(tmp_path):
    events = []

    async def emit(e):
        events.append(e)

    session = AgentSession(tmp_path, emit, tmp_path)
    asyncio.run(session.say_aloud("<think>hidden</think>Here it is: https://example.com/d_p/B07"))
    session.log.close()
    want = {
        "type": "speak",
        "kind": "reply",
        "text": "Here it is: https://example.com/d p/B07",
        "display": "Here it is: https://example.com/d_p/B07",
    }
    assert events == [want]
    assert read_history(session.log.path) == [want]
