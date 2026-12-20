/**
 * PHOTOGRAPHS, AND THE ONE CONVERSION THAT HAS TO HAPPEN ON THE DEVICE.
 *
 * An iPhone shoots HEIC by default. The server's `splitDataUri` refuses
 * anything that is not an image it recognises, and — this is the part that
 * matters — the read SKIPS an unusable frame rather than failing, so a HEIC
 * upload does not produce an error. It produces a thinner estimate, priced from
 * fewer pictures, with nothing on the screen to say why. That is the quietest
 * possible way to be wrong about money, so the conversion is not optional and
 * it happens here, before anything leaves the phone.
 *
 * `expo-image-manipulator` re-encodes to JPEG, which also solves the second
 * problem: a modern phone photograph is 3-5 MB, twelve of them base64-encoded
 * is over 60 MB of JSON, and the edge function would refuse the body long
 * before the model saw it. Resizing to 1600px on the long edge at 70% quality
 * keeps a sofa and a pile of plasterboard perfectly legible — the reader is
 * identifying objects and estimating volume, not reading serial numbers — and
 * brings each frame to roughly 200-400 KB.
 */
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { MAX_IMAGES } from '@blackphoenix/junk-api';

/** Long edge, in pixels. Enough to recognise a thing and judge how big it is. */
const LONG_EDGE = 1600;
const QUALITY = 0.7;

export interface Shot {
  /** The local file, for showing a thumbnail. */
  uri: string;
  /** `data:image/jpeg;base64,…` — what the server is actually sent. */
  dataUri: string;
}

export class PermissionRefused extends Error {}

async function toJpegDataUri(uri: string): Promise<string> {
  const out = await ImageManipulator.manipulateAsync(
    uri,
    [{ resize: { width: LONG_EDGE } }],
    { compress: QUALITY, format: ImageManipulator.SaveFormat.JPEG, base64: true },
  );
  if (!out.base64) throw new Error('That photograph could not be read on the phone.');
  return `data:image/jpeg;base64,${out.base64}`;
}

async function convertAll(assets: { uri: string }[], room: number): Promise<Shot[]> {
  const taking = assets.slice(0, room);
  const shots: Shot[] = [];
  for (const asset of taking) {
    /*
     * One at a time rather than Promise.all. Twelve simultaneous decodes of a
     * 12-megapixel photograph is how an older phone runs out of memory and the
     * app disappears with no message at all.
     */
    shots.push({ uri: asset.uri, dataUri: await toJpegDataUri(asset.uri) });
  }
  return shots;
}

/** Room left before the server would start ignoring frames. */
export function roomLeft(have: number): number {
  return Math.max(0, MAX_IMAGES - have);
}

/**
 * Take one with the camera.
 *
 * Permission is asked for at the moment it is needed rather than at startup:
 * iOS shows the reason string from `app.json`, and a prompt that arrives when
 * somebody has just pressed "Take a photograph" is a prompt they understand.
 */
export async function takePhoto(have: number): Promise<Shot[]> {
  if (roomLeft(have) === 0) return [];
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) {
    throw new PermissionRefused(
      'The camera is not allowed for this app yet. Settings → Black Phoenix Junk → Camera.',
    );
  }
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 1,
    exif: false,
  });
  if (result.canceled) return [];
  return convertAll(result.assets, roomLeft(have));
}

/** Choose from what is already on the phone. */
export async function pickPhotos(have: number): Promise<Shot[]> {
  const room = roomLeft(have);
  if (room === 0) return [];
  const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!permission.granted) {
    throw new PermissionRefused(
      'Photographs are not allowed for this app yet. Settings → Black Phoenix Junk → Photos.',
    );
  }
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: room,
    quality: 1,
    exif: false,
  });
  if (result.canceled) return [];
  return convertAll(result.assets, room);
}
