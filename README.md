# Spotify Shelf Card

An all-in-one Spotify-style Lovelace Media Hub card for Home Assistant and Music Assistant.

## Features
- **Now Playing Hero:** Blurred album artwork backdrop, cover thumbnail, track/artist metadata, transport controls, and Shuffle / Loop All / Loop 1 pills.
- **Active Speaker Volumes:** Automatically shows volume sliders + mute toggles only for speakers currently playing or paused.
- **Collapsible Move Music To:** One-tap `music_assistant.transfer_queue` chips with quiet-hours support.
- **Play On Picker & Live Search:** Choose a target speaker and search Spotify/Music Assistant for tracks, albums, artists, and playlists.
- **Swipeable Shelves:** Live Music Assistant library sorted left-to-right by `last_played_desc`, with a 2×2 Recently Played grid.

## Installation (Home Assistant Marketplace / HACS)
1. In Home Assistant, go to **Settings → Marketplace → ⋮ → Add from link** (Custom repositories).
2. Paste this repository URL and choose **Plugin** as the category.
3. Install **Spotify Shelf Card**.

## Example Card Configuration
```yaml
type: custom:spotify-shelf-card
config_entry_id: YOUR_MUSIC_ASSISTANT_CONFIG_ENTRY_ID
target_helper: input_select.media_target_speaker
quiet_sensor: binary_sensor.media_quiet_hours_active
shuffle_helper: input_boolean.media_living_room_shuffle
repeat_helper: input_select.media_living_room_repeat
play_script: play_living_room_playlist
speakers:
  - name: Living Room
    entity: media_player.living_room_2
```
