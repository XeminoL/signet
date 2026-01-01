from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H = 720, 520
GROUND, INK, DIM = (32, 40, 45), (233, 228, 218), (154, 163, 168)
font = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 22)
small = ImageFont.truetype("C:/Windows/Fonts/segoeui.ttf", 17)


def frame(picture, caption, note="", scale=1.0):
    canvas = Image.new("RGB", (W, H), GROUND)
    box = (W - 60, H - 120)
    fit = min(box[0] / picture.width, box[1] / picture.height) * scale
    shown = picture.resize((round(picture.width * fit), round(picture.height * fit)), Image.LANCZOS)
    canvas.paste(shown, ((W - shown.width) // 2, 24 + (box[1] - shown.height) // 2))
    draw = ImageDraw.Draw(canvas)
    draw.text((W // 2, H - 72), caption, font=font, fill=INK, anchor="mm")
    draw.text((W // 2, H - 40), note, font=small, fill=DIM, anchor="mm")
    return canvas


original = Image.open("data/kodak/kodim23.png").convert("RGB")
signed = Image.open("data/demo/kodim23-signed.png").convert("RGB")
stolen = Image.open("data/demo/stolen.jpg").convert("RGB")
shot = Image.open("data/shots/demo_check.png").convert("RGB").crop((588, 535, 1120, 895))
frames = [(frame(original, "Your photo"), 1600)]
for _ in range(3):
    frames += [(frame(original, "Before signing", "the signature is invisible"), 450), (frame(signed, "After signing", "the signature is invisible"), 450)]
frames += [(frame(stolen, "Someone crops it, flips it, shrinks it, posts it", scale=stolen.width / original.width), 2400)]
frames += [(frame(shot, "Signet still finds it", "60 of 64 bits; a stranger's photo does that 1 time in 27 trillion"), 4200)]
images, durations = zip(*frames)
images[0].save("media/demo.gif", save_all=True, append_images=list(images[1:]), duration=list(durations), loop=0, optimize=True)
print(Path("media/demo.gif").stat().st_size)