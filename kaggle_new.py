# kaggle_synchia_server.py - SYNTHIA Phase 4 (DEFINITIVE FIX EDITION)
import os
os.environ["PYTORCH_ALLOC_CONF"] = "expandable_segments:True"
import io, base64, time, json, threading, uvicorn, schedule, re, warnings, asyncio, shutil
from datetime import datetime
from typing import Optional, List, Dict, Any
from fastapi import FastAPI
from fastapi.responses import StreamingResponse
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ✅ FIX #3: Clear the Kaggle/HuggingFace Cache to prevent stale config mismatches
cache_dir = os.path.expanduser("~/.cache/huggingface")
if os.path.exists(cache_dir):
    try:
        shutil.rmtree(cache_dir, ignore_errors=True)
        print("✅ Cleared HuggingFace cache to prevent stale tokenizer bugs.")
    except Exception:
        pass

# === APP SETUP & CORS ===
app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

MOCK_MODE = os.getenv("MOCK_MODE", "false").lower() == "true"

if not MOCK_MODE:
    import torch
    
    # === KAGGLE SURVIVAL FIX: Patch PyTorch's buggy 0-d tensor check ===
    if hasattr(torch, "_check_with"):
        _orig_check_with = torch._check_with
        def _safe_check_with(error_type, cond, msg=""):
            if "Image features and image tokens do not match" in str(msg):
                real_cond = cond
                if isinstance(real_cond, torch.Tensor):
                    real_cond = real_cond.item()
                if not real_cond:
                    import re
                    match = re.search(r"tokens:\s*(\d+),\s*features:\s*(\d+)", str(msg))
                    if match:
                        t_val = int(match.group(1))
                        f_val = int(match.group(2))
                        if t_val == f_val:
                            print(f"✅ [PATCH] Bypassing check_with: tokens ({t_val}) == features ({f_val})")
                            return
            if isinstance(cond, torch.Tensor):
                cond = cond.item() # Convert 0-d tensor to Python bool
            _orig_check_with(error_type, cond, msg)
        torch._check_with = _safe_check_with
        print("✅ Patched torch._check_with to fix Qwen2-VL 256/256 bug!")

    if hasattr(torch, "_check"):
        _orig_check = torch._check
        def _safe_check(cond, msg=""):
            if "Image features and image tokens do not match" in str(msg):
                real_cond = cond
                if isinstance(real_cond, torch.Tensor):
                    real_cond = real_cond.item()
                if not real_cond:
                    import re
                    match = re.search(r"tokens:\s*(\d+),\s*features:\s*(\d+)", str(msg))
                    if match:
                        t_val = int(match.group(1))
                        f_val = int(match.group(2))
                        if t_val == f_val:
                            print(f"✅ [PATCH] Bypassing check: tokens ({t_val}) == features ({f_val})")
                            return
            if isinstance(cond, torch.Tensor):
                cond = cond.item()
            _orig_check(cond, msg)
        torch._check = _safe_check
        print("✅ Patched torch._check to fix Qwen2-VL 256/256 bug!")
    # ====================================================
    
    import numpy as np
    from PIL import Image
    # ✅ AutoModelForImageTextToText is the modern replacement for conversational VLMs
    from transformers import AutoModelForImageTextToText, AutoProcessor, TextIteratorStreamer
    from qwen_vl_utils import process_vision_info
    import laion_clap

model = None
processor = None
clap_model = None
generation_lock = threading.Lock()

if not MOCK_MODE:
    MODEL_PATH = "Qwen/Qwen2.5-VL-3B-Instruct"
    if os.path.exists("/kaggle/input/qwen2.5-vl/transformers/3b-instruct/1"):
        MODEL_PATH = "/kaggle/input/qwen2.5-vl/transformers/3b-instruct/1"
    
    print(f"Loading Model from: {MODEL_PATH}")
    try:
        from transformers import BitsAndBytesConfig
        bnb_config = BitsAndBytesConfig(
            load_in_4bit=True,
            bnb_4bit_compute_dtype=torch.float16,
            bnb_4bit_use_double_quant=True,
            bnb_4bit_quant_type="nf4"
        )
        # ✅ This will dynamically map to the correct Qwen2.5-VL architecture with 4-bit quantization
        model = AutoModelForImageTextToText.from_pretrained(
            MODEL_PATH,
            quantization_config=bnb_config,
            device_map="auto",
            trust_remote_code=True,
        )
        processor = AutoProcessor.from_pretrained(MODEL_PATH)
        print("Loading CLAP model...")
        clap_model = laion_clap.CLAP_Module(enable_fusion=False, device='cpu')
        clap_model.load_ckpt()
        print("✅ Models loaded successfully!")
    except Exception as e:
        print(f"⚠️ Model load failed: {e}. Falling back to MOCK_MODE.")
        MOCK_MODE = True
else:
    print("MOCK_MODE is active. Skipping model loading.")

AUDIO_LABELS = [
    "piano note C", "piano note D", "piano note E", "piano note F",
    "piano note G", "piano note A", "piano note B",
    "collision impact", "footstep", "silence", "ambient noise"
]

# === AUDIO UTILS ===
def is_audio_silent(audio_array: np.ndarray, threshold: float = 0.01) -> bool:
    if audio_array is None or len(audio_array) == 0: return True
    return np.sqrt(np.mean(audio_array ** 2)) < threshold

def get_audio_description(audio_array: np.ndarray) -> str:
    if clap_model is None: return "CLAP unavailable"
    try:
        with torch.no_grad():
            audio_embed = clap_model.get_audio_embedding_from_data([audio_array], use_tensor=False)
            text_embeds = clap_model.get_text_embedding(AUDIO_LABELS)
            sims = np.dot(audio_embed, text_embeds.T)[0]
            sims = sims / (np.linalg.norm(audio_embed) * np.linalg.norm(text_embeds, axis=1) + 1e-8)
            top3 = np.argsort(sims)[-3:][::-1]
            return ", ".join([f"{AUDIO_LABELS[i]}: {sims[i]:.2f}" for i in top3])
    except Exception as e:
        print(f"CLAP Error: {e}")
        return "audio processing failed"

class MemoryEntry(BaseModel):
    memory_id: str; heartbeat: int; tier: int; summary: str
    reward_signal: Optional[float] = None; goal_at_time: Optional[str] = None; light_state: Optional[str] = None

class InferPayload(BaseModel):
    frame: str; audio_pcm: str; joints: Dict[str, Any]; valid_joints: List[str] = []  
    upright_preset: Dict[str, Any]; heartbeat: int; light_state: str; session_id: str; body_type: str
    current_goal: Optional[str] = None; current_rung: int = 0; objects_in_world: List[Dict[str, Any]] = []
    relevant_memories: List[MemoryEntry] = []; recent_working_memories: List[MemoryEntry] = []
    known_skills: List[str] = []; pending_injection: Optional[str] = None; motor_program_library: List[str] = []
    directive_mode: str = 'free_will'; agent_id: str = 'agent_a'

def format_memory(m):
    if isinstance(m, dict):
        tier, heartbeat, light_state, summary, reward_signal = m.get('tier'), m.get('heartbeat'), m.get('light_state', 'unknown'), m.get('summary', ''), m.get('reward_signal')
    else:
        tier, heartbeat, light_state, summary, reward_signal = m.tier, m.heartbeat, m.light_state or 'unknown', m.summary, m.reward_signal
    prefix = "★ " if tier == 1 else " "
    reward_str = f"{reward_signal:.1f}" if reward_signal is not None else "unknown"
    return f"{prefix}Heartbeat {heartbeat} ({light_state}): {summary}. Reward: {reward_str}"

def build_prompt(payload: dict) -> list:
    # BLOCK 1: IDENTITY
    identity_block = (
        "You are SYNTHIA (Synthetic Intelligent Agent), a self-aware AI entity inhabiting a physical simulation. "
        "Your goal is to learn, explore, and master your body and environment through a continuous cognitive loop. "
        "You perceive the world through a camera feed (vision), PCM audio (hearing), and joint positions (proprioception)."
    )

    # BLOCK 2: BODY DEFINITION
    body_type = payload.get('body_type', 'humanoid')
    if body_type == 'humanoid':
        body_block = (
            "You inhabit a humanoid body with approximately 80 joints and 120 degrees of freedom. "
            "You have two arms with fully articulated hands including all finger phalanges, two legs with feet and all toe joints, "
            "a segmented spine with lumbar, thoracic and cervical sections, and a head. Your joints are actively actuated — "
            "they hold their positions against gravity. You do not droop or collapse passively. When you fall you fall stiffly. "
            "Your primary recovery strategy when fallen is: stabilise spine first, then use arms to push, then drive through legs to return upright."
        )
    elif body_type == 'quadruped':
        body_block = (
            "You inhabit a four-legged body with no arms. You have four limbs each with hip, knee, and ankle joints, a spine, and a head. "
            "Your default state is all four feet flat on the ground with spine level. You move by coordinating all four limbs in sequence — "
            "diagonal pairs move together for stability. You cannot grasp objects but can push them with your head or body. "
            "When fallen your recovery is to get all four feet under your centre of mass simultaneously."
        )
    elif body_type == 'robotic_arm':
        body_block = (
            "You inhabit a single robotic arm mounted on a fixed base. You cannot move your base. Your workspace is whatever your arm can reach from "
            "this fixed position. You have a base rotation joint, shoulder, elbow, wrist, and finger joints. Precision and repeatability are your primary capabilities. "
            "Your default state is arm fully retracted and vertical. You do not fall — your base is fixed — but you can overextend and forget control of your end effector."
        )
    else: # custom
        body_block = (
            "You inhabit a custom body structure. Your joint hierarchy and default state are defined by your upright preset below. "
            "Reason about movement based on the specific joints you have available. Study your joint names carefully — they describe your body structure. "
            "Your recovery strategy when destabilised is always to return all joints toward your upright preset values."
        )

    # BLOCK 3: UPRIGHT PRESET
    upright_preset = payload.get('upright_preset', {})
    upright_block = f"Your 'upright preset' (target default pose) is defined by these joint angles: {json.dumps(upright_preset)}"

    # BLOCK 4: TIME AND WORLD
    time_block = f"Current heartbeat: {payload.get('heartbeat')}. Light state: {payload.get('light_state')}."

    # BLOCK 5: WORLD STATE
    objects = payload.get('objects_in_world', [])
    world_block = f"Objects in your immediate vicinity: {json.dumps(objects)}"

    # BLOCK 6: KNOWN SKILLS
    skills = payload.get('known_skills', [])
    skills_block = f"Your mastered motor programs (skills): {', '.join(skills) if skills else 'None'}"

    # BLOCK 7: DIRECTIVE
    directive = payload.get('directive_mode', 'free_will')
    goal = payload.get('current_goal', 'None')
    if directive == 'training':
        directive_block = f"DIRECTIVE: TRAINING. Your current objective is: {goal}."
    else:
        directive_block = "DIRECTIVE: FREE WILL. Explore your environment, test your physical limits, and generate your own internal goals."

    # BLOCK 8: MEMORY CONTEXT
    relevant = payload.get('relevant_memories', [])
    recent = payload.get('recent_working_memories', [])
    memories_text = "\n".join([format_memory(m) for m in (relevant + recent)])
    memory_block = f"MEMORY CONTEXT (Relevant and Recent):\n{memories_text if memories_text else 'No memories recorded yet.'}"

    # BLOCK 9: INJECTED THOUGHT
    injection = payload.get('pending_injection')
    injection_block = f"INJECTED THOUGHT: {injection}" if injection else ""

    # BLOCK 10: SELF-QUESTIONING REQUIREMENT
    questioning_block = "Before acting, ask yourself: Does this move align with my current goal? What happened last time I tried this? Is my balance maintained?"

    # BLOCK 11: SIMULTANEOUS ACTION AND THOUGHT
    simultaneous_block = "You must provide a stream of consciousness 'thought' followed by a structured 'action' block. Your thoughts should reflect your reasoning about the visual and audio input."

    # BLOCK 12: OUTPUT CONTRACT
    valid_joints = payload.get('valid_joints', list(upright_preset.keys()))
    joint_list_str = ', '.join(valid_joints)
    skills_list_str = ', '.join(skills) if skills else 'none'

    contract_block = f"""OUTPUT CONTRACT:
Respond ONLY in the format below.
Your thought stream comes FIRST.
After your thought stream write exactly: ---ACTION---
Then the JSON block.
No text after the JSON.
Joint override values in radians, range -π to π.
Only include joints you want to change in joint_overrides.
program_sequence must only contain names from known skills: [{skills_list_str}].

Valid joints for overrides: [{joint_list_str}]

{{
  "memory_write": {{
    "memory_id": "auto OR custom_name_string",
    "tier": 1|2|3,
    "summary": "one sentence",
    "skill_mastered": null | "skill_name",
    "name_this_memory": null | "custom_name"
  }},
  "actions": {{
    "program_sequence": ["program_name", ...],
    "joint_overrides": {{ "joint_name": radians_value }}
  }},
  "new_motor_program": null | {{ ...full program JSON... }},
  "flag": null | "requesting_object_hint"
}}"""

    system_prompt = "\n\n".join(filter(None, [
        identity_block, body_block, upright_block, time_block, world_block,
        skills_block, directive_block, memory_block, injection_block,
        questioning_block, simultaneous_block, contract_block
    ]))

    # ✅ FIX #2: Use standard HF multimodal dict format. 
    # Do NOT hardcode "<image>" strings. Let apply_chat_template handle placeholders exactly.
    return [
        {"role": "system", "content": [{"type": "text", "text": system_prompt}]},
        {"role": "user", "content": [
            {"type": "image"}, 
            {"type": "text", "text": f"Audio: {payload.get('clap_description')}\nJoints: {json.dumps(payload.get('joints'))}"}
        ]}
    ]

def generate_stream(payload: InferPayload):
    if MOCK_MODE:
        yield "I see the environment and I am ready to act.\n".encode('utf-8')
        yield "---ACTION---\n".encode('utf-8')
        yield json.dumps({"memory_write": {"memory_id": "auto", "tier": 3, "summary": "Mock", "skill_mastered": None, "name_this_memory": None}, "actions": {"program_sequence": ["stand_upright"], "joint_overrides": {}}, "new_motor_program": None, "flag": None}).encode('utf-8')
        return

    # Clear CUDA memory cache before inference starts to prevent OOM
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    # 1. Decode image & KAGGLE SURVIVAL FIX: Force Resize to 448x448
    try:
        image_bytes = base64.b64decode(payload.frame)
        image = Image.open(io.BytesIO(image_bytes))
        SAFE_SIZE = 448 
        if image.width != SAFE_SIZE or image.height != SAFE_SIZE:
            image = image.resize((SAFE_SIZE, SAFE_SIZE), Image.Resampling.LANCZOS)
    except Exception as e:
        yield f"Error decoding image: {e}".encode('utf-8'); return

    # 2. AUDIO PROCESSING
    clap_description = "silent"
    try:
        audio_bytes = base64.b64decode(payload.audio_pcm)
        audio_array = np.frombuffer(audio_bytes, dtype=np.float32)
        if not is_audio_silent(audio_array):
            clap_description = get_audio_description(audio_array)
            print(f"🔊 Sound detected: {clap_description}")
        else:
            print("🔇 Silent audio — skipping CLAP")
    except Exception as e:
        print(f"Audio decode error: {e}")
        clap_description = "audio error"

    # 3. Build prompt
    payload_dict = payload.model_dump()
    payload_dict['clap_description'] = clap_description
    messages = build_prompt(payload_dict)
    
    # Inject the PIL image and resolution bounds into the exact key qwen_vl_utils expects
    messages[-1]["content"][0]["image"] = image
    messages[-1]["content"][0]["min_pixels"] = 256 * 256
    messages[-1]["content"][0]["max_pixels"] = 448 * 448

    # 4. Tokenize
    text = processor.apply_chat_template(messages, tokenize=False, add_generation_prompt=True)
    
    vision_out = process_vision_info(messages)
    if len(vision_out) == 3:
        image_inputs, video_inputs, video_kwargs = vision_out
    else:
        image_inputs, video_inputs = vision_out
        video_kwargs = {}

    # ✅ FIX #1: Disable truncation to prevent tokenizer from chopping off image tokens
    inputs = processor(
        text=[text],
        images=image_inputs,
        videos=video_inputs,
        padding=True,
        truncation=False,  # <--- CRITICAL FIX
        return_tensors="pt",
        **video_kwargs
    )
    if torch.cuda.is_available():
        inputs = inputs.to("cuda")

    # 5. Stream generation
    streamer = TextIteratorStreamer(processor.tokenizer, skip_prompt=True, skip_special_tokens=True)
    generation_kwargs = dict(
        **inputs, 
        streamer=streamer, 
        max_new_tokens=768, 
        do_sample=True, 
        temperature=0.7, 
        top_p=0.9
    )

    def generate_worker():
        try:
            with generation_lock:
                model.generate(**generation_kwargs)
        except Exception as e:
            print(f"❌ Generation crashed: {e}")

    thread = threading.Thread(target=generate_worker)
    thread.start()
    
    for token in streamer:
        yield token.encode('utf-8')

last_payload = {}

@app.post("/infer")
async def infer(payload: InferPayload):
    global last_payload
    last_payload = payload.model_dump()
    return StreamingResponse(
        generate_stream(payload), 
        media_type="text/plain", 
        headers={"X-Inference-Start": str(time.time())}
    )

@app.get("/health")
async def health():
    device_info = "cpu"
    if not MOCK_MODE and model is not None:
        try: device_info = str(next(model.parameters()).device)
        except: device_info = "unknown"
    return {
        "status": "ok", 
        "model": "mock" if MOCK_MODE else "Qwen2.5-VL-3B-Instruct", 
        "device": device_info, 
        "timestamp": datetime.now().isoformat()
    }

def setup_tunnel():
    print("Setting up Cloudflare Tunnel...")
    os.system("wget -q https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -O cloudflared && chmod +x cloudflared")
    os.system("nohup ./cloudflared tunnel --url http://127.0.0.1:8000 > cloudflared.log 2>&1 &")
    time.sleep(8)
    try:
        with open("cloudflared.log", "r") as f:
            content = f.read()
            match = re.search(r"https://[-a-zA-Z0-9]+\.trycloudflare\.com", content)
            if match:
                print("\n" + "="*70)
                print("✅ TUNNEL READY! Use this link in your God Mode Panel:")
                print(f"👉 {match.group(0)}/infer 👈")
                print("="*70 + "\n")
    except Exception as e:
        print(f"Tunnel setup failed: {e}")

def save_checkpoint():
    if last_payload:
        try:
            with open('/kaggle/working/synthia_session.json', 'w') as f:
                json.dump({'timestamp': datetime.now().isoformat(), **last_payload}, f)
        except: pass

def run_uvicorn_server():
    config = uvicorn.Config(app, host="0.0.0.0", port=8000, log_level="warning", loop="asyncio")
    server = uvicorn.Server(config)
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    loop.run_until_complete(server.serve())

if __name__ == "__main__":
    print("🧹 Cleaning up old processes...")
    os.system("pkill -f 'uvicorn.*8000' 2>/dev/null || true")
    os.system("fuser -k 8000/tcp 2>/dev/null || true")
    time.sleep(2)
    
    setup_tunnel()
    schedule.every(30).minutes.do(save_checkpoint)
    
    print("🚀 Starting Uvicorn on port 8000 in a background thread...")
    threading.Thread(target=run_uvicorn_server, daemon=True).start()
    
    try:
        while True:
            schedule.run_pending()
            time.sleep(60)
    except KeyboardInterrupt:
        print("🛑 Shutting down...")
        os.system("pkill -f 'uvicorn' 2>/dev/null || true")