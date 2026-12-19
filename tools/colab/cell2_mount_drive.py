# Cell 2: Mount Google Drive and verify private sync folder Fieldwork-Colab-Sync
import os
from google.colab import drive

drive.mount("/content/drive", force_remount=False)
SYNC_DIR = "/content/drive/MyDrive/Fieldwork-Colab-Sync"
os.makedirs(os.path.join(SYNC_DIR, "out"), exist_ok=True)
print("[Drive] Mounted! Sync dir:", SYNC_DIR)
print("[Drive] Contents:", sorted(os.listdir(SYNC_DIR)))
