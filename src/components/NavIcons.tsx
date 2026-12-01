import React from 'react';
import { StyleSheet, View } from 'react-native';
import type { TabId } from '../types/app';

interface NavIconProps {
  tab: TabId;
  color: string;
  size?: number;
}

/**
 * Native RN pixel-style geometric line icons (2px crisp strokes)
 * matching the web SVG icons for PHOTOS, BOARDS, HOME, SHOP, MORE.
 */
export const NavIcon: React.FC<NavIconProps> = ({
  tab,
  color,
  size = 18,
}) => {
  switch (tab) {
    case 'photos':
      return (
        <View
          style={[
            styles.box,
            { width: size, height: size - 2, borderColor: color },
          ]}
        >
          <View style={[styles.sunDot, { backgroundColor: color }]} />
          <View style={[styles.horizonBar, { backgroundColor: color }]} />
        </View>
      );

    case 'boards':
      return (
        <View style={[styles.gridWrap, { width: size, height: size }]}>
          <View style={[styles.cell, { borderColor: color }]} />
          <View style={[styles.cell, { borderColor: color }]} />
          <View style={[styles.cell, { borderColor: color }]} />
          <View style={[styles.cellGap, { borderColor: color }]} />
        </View>
      );

    case 'home':
      return (
        <View style={[styles.homeWrap, { width: size, height: size }]}>
          <View style={[styles.roofBar, { backgroundColor: color }]} />
          <View style={[styles.houseBody, { borderColor: color }]}>
            <View style={[styles.door, { borderColor: color }]} />
          </View>
        </View>
      );

    case 'shop':
      return (
        <View style={[styles.shopWrap, { width: size, height: size }]}>
          <View style={[styles.bagHandle, { borderColor: color }]} />
          <View style={[styles.bagBody, { borderColor: color }]}>
            <View style={[styles.bagDot, { backgroundColor: color }]} />
          </View>
        </View>
      );

    case 'more':
      return (
        <View style={[styles.moreWrap, { width: size, height: size }]}>
          <View style={[styles.lineBar, { backgroundColor: color }]} />
          <View style={[styles.lineBar, { backgroundColor: color }]} />
          <View style={[styles.lineBar, { backgroundColor: color }]} />
        </View>
      );
  }
};

const styles = StyleSheet.create({
  box: {
    borderWidth: 2,
    justifyContent: 'space-between',
    padding: 2,
  },
  sunDot: {
    width: 3,
    height: 3,
    alignSelf: 'flex-end',
  },
  horizonBar: {
    height: 2,
    width: '100%',
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignContent: 'space-between',
  },
  cell: {
    width: 7,
    height: 7,
    borderWidth: 2,
  },
  cellGap: {
    width: 7,
    height: 7,
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  homeWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  roofBar: {
    width: 14,
    height: 2,
    marginBottom: 1,
  },
  houseBody: {
    width: 14,
    height: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  door: {
    width: 5,
    height: 6,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    borderRightWidth: 2,
  },
  shopWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  bagHandle: {
    width: 8,
    height: 4,
    borderTopWidth: 2,
    borderLeftWidth: 2,
    borderRightWidth: 2,
  },
  bagBody: {
    width: 14,
    height: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bagDot: {
    width: 3,
    height: 3,
  },
  moreWrap: {
    justifyContent: 'space-around',
    paddingVertical: 2,
  },
  lineBar: {
    height: 2,
    width: '100%',
  },
});
