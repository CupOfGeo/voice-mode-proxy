from voice_mode_proxy.agent import SYSTEM_PROMPT, VOICE_PROMPT, full_prompt
from voice_mode_proxy.tunables import Tunables, _defaults


def test_system_part_always_sent_notes_after_it():
    assert full_prompt("Say dog.") == f"{SYSTEM_PROMPT}\nSay dog.\n"
    assert full_prompt("  ") == SYSTEM_PROMPT
    assert "vmp send" in SYSTEM_PROMPT and "vmp send" not in VOICE_PROMPT


def test_empty_notes_and_old_full_prompt_both_load():
    base = _defaults().model_dump()
    assert Tunables.model_validate({**base, "voice_prompt": ""}).voice_prompt == ""
    old = "You are being used through a voice interface. Two or three short sentences."
    assert full_prompt(Tunables.model_validate({**base, "voice_prompt": old}).voice_prompt).endswith(old + "\n")
