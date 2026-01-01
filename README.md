# Signet

Signs your photos with a signature nobody can see, and finds it again after someone crops, flips, shrinks or recompresses them.

![A photo is signed, cropped and posted, and Signet still finds the signature](docs/demo.gif)

Double-click `run.cmd` and a page opens in your browser. Type a secret phrase, drop in photos to sign them, or drop in a photo you found next to your own copy to check it. Nothing leaves your computer.

![How one of the 64 bits gets written](docs/one-bit.svg)

To redo the tests: `pip install -r requirements.txt`, `python tools/download.py`, then `python tools/evaluate.py data/div2k` and `python tools/false_alarm.py`.

Test photos: Kodak Lossless True Color Image Suite, DIV2K.