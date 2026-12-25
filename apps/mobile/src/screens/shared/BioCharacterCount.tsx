import { Text } from 'react-native';
import { colors, typography } from '@internably/ui/src';

export const BIO_CHARACTER_LIMIT = 300;

export default function BioCharacterCount({ count, edited }: { count: number; edited: boolean }) {
  const overLimit = count > BIO_CHARACTER_LIMIT;
  const guidance = edited
    ? `Shorten your bio to ${BIO_CHARACTER_LIMIT} characters to save.`
    : `Your current bio can stay. Edits must fit within ${BIO_CHARACTER_LIMIT} characters.`;

  return (
    <Text style={{ ...typography.secondary, color: overLimit && edited ? '#B42318' : colors.muted }}>
      {count} / {BIO_CHARACTER_LIMIT}{overLimit && ` · ${guidance}`}
    </Text>
  );
}
