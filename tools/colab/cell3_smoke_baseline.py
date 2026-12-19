# Cell 3: Smoke-test full end-to-end Colab T4 OptiX pipeline (unpack bundle + render baseline turnaround & P0 diagnostic strips)
import subprocess, sys

SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"

# Unpack bundle + render baseline character turnaround
subprocess.run(
    [sys.executable, "-c",
     "import tarfile, os; os.makedirs('/content/fieldwork', exist_ok=True); "
     f"tarfile.open('{SYNC_DIR}/fieldwork_bundle.tar.gz', 'r:gz').extractall('/content/fieldwork'); print('Unpacked!')"],
    check=True,
)

for task in ("turnaround", "p0"):
    print(f"\n=== Running Colab GPU task: {task} ===")
    subprocess.run(
        [sys.executable, "/content/fieldwork/tools/colab/colab_runner.py",
         "--drive-dir", SYNC_DIR,
         "--task", task,
         "--tag", "baseline",
         "--samples", "16",
         "--no-unpack"],
        check=True,
    )
