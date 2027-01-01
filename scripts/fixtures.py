"""Writes the tiny models the tests load.

They have random weights, so what they say is nonsense. They exist to put real files through
llama.cpp and Candle: loading, reading, writing, stopping and reusing what was already read.

    pip install numpy gguf safetensors && python3 scripts/fixtures.py
"""
import json, pathlib
import gguf, numpy as np
from safetensors.numpy import save_file

out = pathlib.Path(__file__).parent.parent / "crates/impel-core/tests"
rng = np.random.default_rng(7)
w = lambda *shape, s=0.3: (rng.normal(size=shape) * s).astype(np.float32)

# GPT-2's printable stand-ins for the 256 bytes.
keep = [*range(33, 127), *range(161, 173), *range(174, 256)]
chars, spare = [], 256
for b in range(256):
    chars.append(chr(b) if b in keep else chr(spare))
    spare += b not in keep
special = ["<|im_end|>", "<|im_start|>", "<|endoftext|>", "<think>", "</think>"]
vocab = chars + ["ĠĠ"] + special
E, F, H, L = 32, 64, 4, 2

g = gguf.GGUFWriter(out / "tiny.gguf", "llama")
g.add_context_length(8192); g.add_embedding_length(E); g.add_block_count(L); g.add_feed_forward_length(F)
g.add_head_count(H); g.add_head_count_kv(H); g.add_layer_norm_rms_eps(1e-5); g.add_rope_dimension_count(E // H)
g.add_tokenizer_model("gpt2"); g.add_tokenizer_pre("qwen2"); g.add_token_list(vocab); g.add_token_merges(["Ġ Ġ"])
g.add_token_types([gguf.TokenType.NORMAL] * 257 + [gguf.TokenType.CONTROL] * 3 + [gguf.TokenType.USER_DEFINED] * 2)
g.add_eos_token_id(257); g.add_add_bos_token(False)
g.add_tensor("token_embd.weight", w(len(vocab), E)); g.add_tensor("output_norm.weight", np.ones(E, np.float32)); g.add_tensor("output.weight", w(len(vocab), E))
for i in range(L):
    p = f"blk.{i}."
    for n in ("attn_norm", "ffn_norm"): g.add_tensor(p + n + ".weight", np.ones(E, np.float32))
    for n in ("attn_q", "attn_k", "attn_v", "attn_output"): g.add_tensor(p + n + ".weight", w(E, E))
    g.add_tensor(p + "ffn_gate.weight", w(F, E)); g.add_tensor(p + "ffn_up.weight", w(F, E)); g.add_tensor(p + "ffn_down.weight", w(E, F))
g.write_header_to_file(); g.write_kv_data_to_file(); g.write_tensors_to_file(); g.close()

# Whisper, shrunk.
D, words = 16, chars + ["<|endoftext|>", "<|startoftranscript|>", "<|en|>", "<|zh|>", "<|translate|>", "<|transcribe|>", "<|notimestamps|>"]
ears = out / "ears"; ears.mkdir(exist_ok=True)
(ears / "whisper-config.json").write_text(json.dumps(dict(num_mel_bins=80, max_source_positions=1500, d_model=D, encoder_attention_heads=2, encoder_layers=1,
    vocab_size=len(words), max_target_positions=64, decoder_attention_heads=2, decoder_layers=1, suppress_tokens=[1, 2])))
(ears / "whisper-tokenizer.json").write_text(json.dumps(dict(model=dict(vocab={c: i for i, c in enumerate(chars)}),
    added_tokens=[dict(id=i, content=c) for i, c in enumerate(words) if i >= 256])))
t = {"model.encoder.conv1.weight": w(D, 80, 3), "model.encoder.conv1.bias": w(D), "model.encoder.conv2.weight": w(D, D, 3), "model.encoder.conv2.bias": w(D),
     "model.encoder.embed_positions.weight": w(1500, D), "model.decoder.embed_tokens.weight": w(len(words), D), "model.decoder.embed_positions.weight": w(64, D)}
for side in ("encoder", "decoder"):
    p = f"model.{side}."
    norm = lambda n: t.update({p + n + ".weight": np.ones(D, np.float32), p + n + ".bias": np.zeros(D, np.float32)})
    norm("layer_norm")
    for a in ("self_attn", "encoder_attn")[: 1 + (side == "decoder")]:
        norm(f"layers.0.{a}_layer_norm")
        for k in ("q_proj", "k_proj", "v_proj", "out_proj"):
            t[f"{p}layers.0.{a}.{k}.weight"] = w(D, D)
            if k != "k_proj": t[f"{p}layers.0.{a}.{k}.bias"] = w(D)
    norm("layers.0.final_layer_norm")
    t[p + "layers.0.fc1.weight"], t[p + "layers.0.fc1.bias"], t[p + "layers.0.fc2.weight"], t[p + "layers.0.fc2.bias"] = w(4 * D, D), w(4 * D), w(D, 4 * D), w(D)
save_file({k: np.ascontiguousarray(v) for k, v in t.items()}, ears / "whisper.safetensors")
