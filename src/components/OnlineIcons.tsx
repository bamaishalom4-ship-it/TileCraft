import React from 'react';
import { StyleSheet, View } from 'react-native';

export type OnlineIconName =
  | 'envelope'
  | 'key'
  | 'duel'
  | 'linked-players'
  | 'history';

interface OnlineIconProps {
  name: OnlineIconName;
  color: string;
  size?: number;
}

/**
 * Native RN geometric pixel-line icons matching OnlineIcons.web.tsx.
 */
export const OnlineIcon: React.FC<OnlineIconProps> = ({
  name,
  color,
  size = 20,
}) => {
  switch (name) {
    case 'envelope':
      return (
        <View style={[styles.envelope, { width: size, height: size - 4, borderColor: color }]}>
          <View style={[styles.flapBar, { backgroundColor: color }]} />
        </View>
      );
    case 'key':
      return (
        <View style={[styles.keyWrap, { width: size, height: size }]}>
          <View style={[styles.keyRing, { borderColor: color }]} />
          <View style={[styles.keyStem, { backgroundColor: color }]} />
        </View>
      );
    case 'duel':
      return (
        <View style={[styles.duelWrap, { width: size, height: size }]}>
          <View style={[styles.duelBox, { borderColor: color }]} />
          <View style={[styles.duelBox, { borderColor: color }]} />
        </View>
      );
    case 'linked-players':
      return (
        <View style={[styles.duelWrap, { width: size, height: size }]}>
          <View style={[styles.linkedBox, { borderColor: color }]} />
          <View style={[styles.linkBridge, { backgroundColor: color }]} />
          <View style={[styles.linkedBox, { borderColor: color }]} />
        </View>
      );
    case 'history':
      return (
        <View style={[styles.clockBox, { width: size - 2, height: size - 2, borderColor: color }]}>
          <View style={[styles.clockHandV, { backgroundColor: color }]} />
          <View style={[styles.clockHandH, { backgroundColor: color }]} />
        </View>
      );
  }
};

const styles = StyleSheet.create({
  envelope: {
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  flapBar: {
    width: '65%',
    height: 2,
  },
  keyWrap: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  keyRing: {
    width: 8,
    height: 8,
    borderWidth: 2,
  },
  keyStem: {
    width: 9,
    height: 2,
  },
  duelWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  duelBox: {
    width: 8,
    height: 12,
    borderWidth: 2,
  },
  linkedBox: {
    width: 7,
    height: 12,
    borderWidth: 2,
  },
  linkBridge: {
    width: 4,
    height: 2,
  },
  clockBox: {
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  clockHandV: {
    width: 2,
    height: 5,
  },
  clockHandH: {
    width: 5,
    height: 2,
    marginLeft: 3,
  },
});
