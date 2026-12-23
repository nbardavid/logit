#!/bin/sh
# Every icon file, from the two renders of studio.py:
#   blender -b -P studio.py -- full 1024 96 "$PWD/full.png"
#   blender -b -P studio.py -- small 256 64 "$PWD/small.png"
#   ./icons.sh
set -e
cd "$(dirname "$0")"
root=../../..
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# The macOS tile: 824 of 1024, its corners, and the soft shadow under it.
tile() {
  magick -size 824x824 xc:none -fill white -draw 'roundrectangle 0,0,823,823,186,186' "$tmp/mask.png"
  magick "$1" -strip -alpha set -resize 824x824 "$tmp/mask.png" -compose DstIn -composite \
    -background none -gravity center -compose Over -extent 1024x1024 "$tmp/tile.png"
  magick "$tmp/tile.png" \( +clone -background black -shadow 30x10+0+10 \) +swap \
    -background none -layers merge +repage -gravity center -crop 1024x1024+0+0 +repage "$2"
}
tile full.png "$tmp/full.png"
tile small.png "$tmp/small.png"

set_dir="$tmp/icon.iconset"
mkdir "$set_dir"
for s in 16 32 128 256 512; do
  for k in 1 2; do
    px=$((s * k)); from=full; [ $px -le 32 ] && from=small
    suffix=; [ $k = 2 ] && suffix=@2x
    magick "$tmp/$from.png" -resize ${px}x${px} "PNG32:$set_dir/icon_${s}x${s}$suffix.png"
  done
done
icons=$root/src-tauri/icons
iconutil -c icns "$set_dir" -o $icons/icon.icns
cp "$set_dir/icon_32x32.png" $icons/32x32.png
cp "$set_dir/icon_128x128.png" $icons/128x128.png
cp "$set_dir/icon_128x128@2x.png" $icons/128x128@2x.png
cp "$set_dir/icon_512x512.png" $icons/icon.png

# The phone rounds the corners itself: full squares, no transparency.
phone=$root/public/mobile
magick full.png -strip -alpha off -resize 512x512 $phone/icon-512.png
magick full.png -strip -alpha off -resize 512x512 $phone/icon-maskable-512.png
magick full.png -strip -alpha off -resize 192x192 $phone/icon-192.png
magick full.png -strip -alpha off -resize 180x180 $phone/apple-touch-icon.png

# The mark inside the window (Settings › About, the first launch).
mkdir -p $root/src/assets
magick full.png -strip -alpha off -resize 192x192 -quality 90 $root/src/assets/mark.webp
