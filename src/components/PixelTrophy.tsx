import React from 'react';
import { StyleSheet, View } from 'react-native';

interface PixelTrophyProps {
  size?: number;
  calm?: boolean;
}

/**
 * Native RN geometric pixel trophy matching PixelTrophy.web.tsx.
 */
export const PixelTrophy: React.FC<PixelTrophyProps> = ({
  size = 84,
  calm = false,
}) => {
  const main = calm ? '#D8D4C8' : '#FF8A16';
  const hi = calm ? '#F4F3EF' : '#FFF0D0';
  const scale = size / 84;

  return (
    <View style={[styles.wrap, { width: size, height: size }]}>
      <View
        style={[
          styles.cup,
          {
            width: 44 * scale,
            height: 36 * scale,
            backgroundColor: main,
          },
        ]}
      >
        <View
          style={[
            styles.highlight,
            {
              width: 8 * scale,
              height: 22 * scale,
              backgroundColor: hi,
            },
          ]}
        />
      </View>
      <View
        style={[
          styles.stem,
          {
            width: 14 * scale,
            height: 14 * scale,
            backgroundColor: main,
          },
        ]}
      />
      <View
        style={[
          styles.base,
          {
            width: 46 * scale,
            height: 16 * scale,
          },
        ]}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  cup: {
    borderWidth: 3,
    borderColor: '#161820',
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
    paddingTop: 4,
    paddingLeft: 6,
  },
  highlight: {
    borderRadius: 1,
  },
  stem: {
    borderLeftWidth: 3,
    borderRightWidth: 3,
    borderColor: '#161820',
  },
  base: {
    backgroundColor: '#3A3D42',
    borderWidth: 3,
    borderColor: '#161820',
    borderRadius: 2,
  },
});
