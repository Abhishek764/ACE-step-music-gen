"""CPU-only setup jobs for the music generator (no GPU / payment method needed).

    modal run setup_models.py::download_models   # pre-fetch ~30 GB of weights into volumes
    modal run setup_models.py::check_storage     # verify S3-compatible storage credentials
"""
import os

import modal

from main import (
    ACE_STEP_REPO,
    IMAGE_MODEL_ID,
    LLM_MODEL_ID,
    hf_volume,
    image,
    make_s3_client,
    model_volume,
    music_gen_secrets,
)

setup_app = modal.App("music-generator-setup")
setup_image = image.add_local_python_source("main")


@setup_app.function(
    image=setup_image,
    volumes={"/models": model_volume, "/.cache/huggingface": hf_volume},
    timeout=3600,
)
def download_models():
    """One-off: pre-fetch all model weights into the Modal volumes so GPU
    containers start quickly. Run with `modal run setup_models.py::download_models`."""
    from huggingface_hub import snapshot_download

    # ACE-Step expects music_dcae_f8c8/, music_vocoder/, ace_step_transformer/
    # and umt5-base/ directly inside its checkpoint dir.
    snapshot_download(ACE_STEP_REPO, local_dir="/models")
    model_volume.commit()

    snapshot_download(LLM_MODEL_ID)
    snapshot_download(
        IMAGE_MODEL_ID,
        allow_patterns=["*.json", "*.txt", "*.fp16.safetensors"],
    )
    hf_volume.commit()
    print("Models downloaded.")


@setup_app.function(image=setup_image, secrets=[music_gen_secrets])
def check_storage():
    """Sanity check: upload + read back a tiny object with the configured S3 creds.
    Run with `modal run setup_models.py::check_storage`."""
    s3 = make_s3_client()
    bucket = os.environ["S3_BUCKET_NAME"]
    s3.put_object(Bucket=bucket, Key="healthcheck.txt", Body=b"ok")
    body = s3.get_object(Bucket=bucket, Key="healthcheck.txt")["Body"].read()
    print("Storage OK:", body)
