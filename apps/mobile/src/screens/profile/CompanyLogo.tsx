import { Feather } from '@expo/vector-icons';
import { skipToken, useQuery } from '@tanstack/react-query';
import React, { useState } from 'react';
import { Alert, Image, Linking, Pressable, StyleSheet, View, type ImageSourcePropType } from 'react-native';
import { colors } from '@internably/ui/src';
import { ResourcesApi } from '@/api/resources';

const companyLogos: Array<{ aliases: string[]; source: ImageSourcePropType }> = [
  {
    // https://commons.wikimedia.org/wiki/File:Google_icon_2025.png
    aliases: ['google', 'google llc', 'google inc', 'google inc.'],
    source: require('../../../assets/company-logos/google.png'),
  },
  {
    // https://commons.wikimedia.org/wiki/File:Microsoft_logo.svg
    aliases: ['microsoft', 'microsoft corporation', 'microsoft corp', 'microsoft corp.'],
    source: require('../../../assets/company-logos/microsoft.png'),
  },
  {
    // https://press.aboutamazon.com/logos
    aliases: ['amazon', 'amazon.com', 'amazon.com inc', 'amazon.com inc.', 'amazon.com, inc.', 'amazon inc.'],
    source: require('../../../assets/company-logos/amazon.png'),
  },
  {
    // https://press.aboutamazon.com/logos
    aliases: ['aws', 'amazon web services', 'amazon web services inc.', 'amazon web services, inc.'],
    source: require('../../../assets/company-logos/aws.png'),
  },
  {
    // https://commons.wikimedia.org/wiki/File:Goldman_Sachs.svg
    aliases: [
      'goldman sachs',
      'goldman sachs group',
      'goldman sachs group, inc.',
      'the goldman sachs group',
      'the goldman sachs group, inc.',
      'goldman sachs & co. llc',
      'goldman sachs international',
    ],
    source: require('../../../assets/company-logos/goldman-sachs.png'),
  },
  {
    // https://southwestern.com/companies/southwestern-advantage/
    aliases: [
      'southwestern company',
      'the southwestern company',
      'southwestern advantage',
      'southwestern advantage inc.',
      'southwestern advantage, inc.',
    ],
    source: require('../../../assets/company-logos/southwestern-advantage.png'),
  },
];

const logoByAlias = new Map(
  companyLogos.flatMap(({ aliases, source }) => aliases.map((alias) => [alias, source] as const)),
);

function openLogoLink(url: string) {
  void Linking.openURL(url).catch(() => Alert.alert('Couldn’t open the logo link.'));
}

export default function CompanyLogo({ companyName, companyId }: { companyName: string; companyId?: string }) {
  const companyKey = companyName.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
  const bundledLogo = logoByAlias.get(companyKey);
  const { data: remoteLogo } = useQuery({
    queryKey: ['company-logo', companyId],
    queryFn: companyId && bundledLogo === undefined ? ({ signal }) => ResourcesApi.companyLogo(companyId, signal) : skipToken,
    staleTime: (query) => query.state.data ? 24 * 60 * 60 * 1000 : 5 * 60 * 1000,
    retry: false,
  });
  const source = bundledLogo ?? (remoteLogo ? { uri: remoteLogo.imageUrl } : undefined);
  const sourceKey = bundledLogo ?? remoteLogo?.imageUrl;
  const [failedSource, setFailedSource] = useState<ImageSourcePropType | string>();
  const showLogo = source !== undefined && sourceKey !== failedSource;

  const icon = showLogo ? (
    <Image source={source} style={styles.logo} resizeMode="contain" onError={() => setFailedSource(sourceKey)} />
  ) : (
    <Feather name="briefcase" size={18} color={colors.primary} />
  );

  if (showLogo && remoteLogo && bundledLogo === undefined) {
    const viewLicense = remoteLogo.licenseUrl;
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${companyName} logo credits`}
        style={[styles.iconSlot, styles.logoBackground]}
        hitSlop={8}
        onPress={() => Alert.alert(
          `${companyName} logo`,
          [remoteLogo.credit, remoteLogo.license, 'Wikimedia Commons'].filter(Boolean).join('\n'),
          [
            { text: 'Close', style: 'cancel' },
            { text: 'View source', onPress: () => openLogoLink(remoteLogo.sourceUrl) },
            ...(viewLicense ? [{ text: 'View license', onPress: () => openLogoLink(viewLicense) }] : []),
          ],
        )}
      >
        {icon}
      </Pressable>
    );
  }

  return (
    <View style={[styles.iconSlot, showLogo && styles.logoBackground]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {icon}
    </View>
  );
}

const styles = StyleSheet.create({
  iconSlot: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 5,
  },
  logoBackground: { backgroundColor: colors.surface },
  logo: { width: 19, height: 19 },
});
