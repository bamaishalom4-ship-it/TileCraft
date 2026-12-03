import React, { useEffect, useMemo, useState } from 'react';
import { Image, type ImageStyle, type StyleProp } from 'react-native';
import { getCommunityThumbnailCandidates } from '../utils/thumbnailUrl';

interface PuzzleThumbnailImageProps {
  imageUrl: string;
  thumbnailUrl?: string | null;
  style?: StyleProp<ImageStyle>;
  accessibilityLabel?: string;
}

/**
 * Renders a 256px WebP Community thumbnail (explicit `thumbnailUrl` or sibling `_thumb.webp`)
 * for list rows and Marketplace cards, automatically falling back to `imageUrl` for any
 * legacy item not yet backfilled. Full-resolution `imageUrl` is reserved for preview sheets & play.
 */
export const PuzzleThumbnailImage: React.FC<PuzzleThumbnailImageProps> = ({
  imageUrl,
  thumbnailUrl,
  style,
  accessibilityLabel,
}) => {
  const candidates = useMemo(
    () => getCommunityThumbnailCandidates(imageUrl, thumbnailUrl),
    [imageUrl, thumbnailUrl]
  );
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    setIdx(0);
  }, [imageUrl, thumbnailUrl]);

  const activeUri = candidates[idx] ?? imageUrl;

  return (
    <Image
      source={{ uri: activeUri }}
      style={style}
      resizeMode="cover"
      accessibilityLabel={accessibilityLabel}
      onError={() => {
        if (idx + 1 < candidates.length) {
          setIdx((cur) => cur + 1);
        }
      }}
    />
  );
};
