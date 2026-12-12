"""Demo UI: chat on the left, live agent trace (searches, pages read) in an expander.

    streamlit run app.py
"""

import streamlit as st

from agent import MODEL, run_agent

st.set_page_config(page_title="Claude + Tavily agent", layout="wide")
st.title("Claude + Tavily agent")
st.caption(f"Model: {MODEL} · real-time web via Tavily")

if "history" not in st.session_state:
    st.session_state.history = []   # raw API messages (for follow-ups)
    st.session_state.chat = []      # (role, text) pairs for display

for role, text in st.session_state.chat:
    st.chat_message(role).markdown(text)

if prompt := st.chat_input("Ask anything that needs fresh web data"):
    st.chat_message("user").markdown(prompt)
    with st.chat_message("assistant"):
        trace = st.status("Researching...", expanded=True)
        counts = {"searches": 0, "pages": 0}

        def emit(ev):
            if ev["type"] == "tool_call":
                if ev["name"] == "web_search":
                    counts["searches"] += 1
                    trace.write(f"🔎 **search**: {ev['input'].get('query')}")
                else:
                    counts["pages"] += 1
                    trace.write(f"📄 **{ev['name']}**: {ev['input']}")
            elif ev["type"] == "thinking" and ev["text"]:
                trace.caption(ev["text"][:300])
            elif ev["type"] == "notice":
                trace.warning(ev["text"])

        answer, st.session_state.history = run_agent(prompt, emit=emit, history=st.session_state.history)
        trace.update(label=f"Done: {counts['searches']} searches, {counts['pages']} page tools",
                     state="complete", expanded=False)
        st.markdown(answer)
    st.session_state.chat += [("user", prompt), ("assistant", answer)]
