from pathlib import Path

import cloudinary
import cloudinary.uploader
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
load_dotenv(BASE_DIR / ".env")

cloudinary.config(
    cloud_name=__import__("os").getenv("CLOUDINARY_CLOUD_NAME"),
    api_key=__import__("os").getenv("CLOUDINARY_API_KEY"),
    api_secret=__import__("os").getenv("CLOUDINARY_API_SECRET"),
    secure=True,
)

MEDIA_DIR = BASE_DIR / "media"

FOLDERS = [
    "provider_profiles",
    "provider_work_photos",
]

for folder in FOLDERS:
    folder_path = MEDIA_DIR / folder

    if not folder_path.exists():
        print(f"Folder not found: {folder}")
        continue

    for file_path in folder_path.iterdir():
        if not file_path.is_file():
            continue

        public_id = f"{folder}/{file_path.stem}"

        try:
            result = cloudinary.uploader.upload(
                str(file_path),
                public_id=public_id,
                overwrite=True,
                resource_type="image",
            )

            print(f"SUCCESS: {file_path.name}")
            print(f"URL: {result['secure_url']}")

        except Exception as error:
            print(f"FAILED: {file_path.name}")
            print(error)

print("\nProvider image transfer finished.")