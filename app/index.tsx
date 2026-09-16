import { View, ActivityIndicator } from 'react-native';
import { ScreenContainer } from '@/components/ScreenContainer';

export default function Index() {
  return (
    <ScreenContainer>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#0d9fff" />
      </View>
    </ScreenContainer>
  );
}
