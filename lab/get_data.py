import io
import urllib.request
import zipfile
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
KODAK = "https://raw.githubusercontent.com/MohamedBakrAli/Kodak-Lossless-True-Color-Image-Suite/master/PhotoCD_PCD0992/{:02d}.png"
DIV2K = "https://data.vision.ee.ethz.ch/cvl/DIV2K/DIV2K_valid_HR.zip"


def fetch(url):
    with urllib.request.urlopen(url) as response:
        return response.read()


(DATA / "kodak").mkdir(parents=True, exist_ok=True)
for i in range(1, 25):
    body = fetch(KODAK.format(i))
    if body.startswith(b"\x89PNG"):
        (DATA / "kodak" / f"kodim{i:02d}.png").write_bytes(body)
(DATA / "div2k").mkdir(parents=True, exist_ok=True)
with zipfile.ZipFile(io.BytesIO(fetch(DIV2K))) as archive:
    for member in archive.infolist():
        name = Path(member.filename).name
        if name.endswith(".png") and ".." not in Path(member.filename).parts:
            (DATA / "div2k" / name).write_bytes(archive.read(member))
print(len(list((DATA / "kodak").glob("*.png"))), "Kodak photos,", len(list((DATA / "div2k").glob("*.png"))), "DIV2K photos")