import { useEffect, useState, type ReactNode } from 'react';
import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text, View, TouchableOpacity, StyleSheet, AppState } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { supabase } from './config/supabase';
import { registerForPushNotifications } from './lib/pushNotifications';
import { navigationIntegration, identifyUser } from './lib/sentry';
import HomeScreen from './screens/HomeScreen';
import ExploreScreen from './screens/ExploreScreen';
import ExploreAreaScreen from './screens/ExploreAreaScreen';
import EventsScreen from './screens/EventsScreen';
import ProfileScreen from './screens/ProfileScreen';
import NewsScreen from './screens/NewsScreen';
import SocialScreen from './screens/SocialScreen';
import DiscoverScreen from './screens/DiscoverScreen';
import TrafficScreen from './screens/TrafficScreen';
import SearchScreen from './screens/SearchScreen';
import TrendingScreen from './screens/TrendingScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { UpdateRequired } from './components/UpdateRequired';
import { checkForRequiredUpdate, type UpdateCheck } from './lib/appVersion';
import { ThemeProvider, useTheme, polished } from './contexts/ThemeContext';
import { CreatePostModalProvider } from './contexts/CreatePostModalContext';
import { StoryCreatorProvider } from './contexts/StoryCreatorContext';
import { useAuthKey } from './lib/authUser';

const Tab = createBottomTabNavigator();

// Events and Social read the signed-in user once when they mount, and tabs
// stay mounted; keying them by account remounts them on sign-in or sign-out.
function EventsTab() {
  return <EventsScreen key={useAuthKey()} />;
}
function SocialTab() {
  return <SocialScreen key={useAuthKey()} />;
}

function AppNavigator() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const navigationRef = useNavigationContainerRef();

  // On every auth change: tag crash reports with the account (id only) and
  // register the Expo push token. Both are idempotent — the token insert is
  // UNIQUE(user_id, expo_token) on the DB side — so no dedup logic here.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      identifyUser(session?.user?.id ?? null);
      if (session?.user) registerForPushNotifications(session.user.id);
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      identifyUser(session?.user?.id ?? null);
      if (session?.user) registerForPushNotifications(session.user.id);
    });
    return () => { cancelled = true; sub.subscription.unsubscribe(); };
  }, []);

  return (
    <NavigationContainer
      ref={navigationRef}
      // Screen-change breadcrumbs, so a crash report says where the user was.
      onReady={() => navigationIntegration?.registerNavigationContainer(navigationRef)}
    >
      <Tab.Navigator
        // Back returns to the screen you came from. Search, Traffic, News,
        // Trending and the rest are hidden tabs, and the tab default
        // ('firstRoute') sent every back arrow and Android's back button to
        // Home, so Search -> venue -> back lost the search (audit CORE-10).
        backBehavior="history"
        // Each screen gets its own boundary, so a render error in one screen
        // shows the fallback there and leaves the tab bar and the other
        // screens working. The root boundary still catches anything outside.
        screenLayout={({ children }) => <ErrorBoundary>{children}</ErrorBoundary>}
        tabBar={(props) => {
          // Polished V2 tab bar: floating capsule, gold-filled active pill,
          // glass blur emulated by darker translucent fill.
          //
          // A route hides itself from the bar by declaring `tabBarButton: () =>
          // null`, and we filter on that declaration rather than on a hardcoded
          // list of names. The list was a trap: adding the Traffic screen put a
          // sixth tab in the bar and squeezed every label until "Explore"
          // wrapped onto two lines, with nothing in the new screen's own code
          // to suggest why.
          const { state, descriptors, navigation } = props;
          const visibleRoutes = state.routes.filter(
            route => descriptors[route.key].options.tabBarButton === undefined,
          );

          return (
            <View style={[tabStyles.wrap, { paddingBottom: insets.bottom + 12 }]}>
              <View style={tabStyles.capsule}>
                {visibleRoutes.map((route) => {
                  const { options } = descriptors[route.key];
                  const isFocused = state.index === state.routes.findIndex(r => r.key === route.key);

                  const onPress = () => {
                    const event = navigation.emit({
                      type: 'tabPress',
                      target: route.key,
                      canPreventDefault: true,
                    });
                    if (!isFocused && !event.defaultPrevented) {
                      navigation.navigate(route.name);
                    }
                  };

                  const label = typeof options.tabBarLabel === 'function'
                    ? route.name
                    : (options.tabBarLabel || route.name);

                  const activeColor = '#18181B';
                  const inactiveColor = colors.textSecondary;

                  return (
                    <TouchableOpacity
                      key={route.key}
                      accessibilityRole="button"
                      // Without this the tab announced only "button" — the
                      // label sits in a nested <Text> that the accessibility
                      // tree does not surface on its own.
                      accessibilityLabel={String(label)}
                      accessibilityState={isFocused ? { selected: true } : {}}
                      onPress={onPress}
                      style={tabStyles.tab}
                      activeOpacity={0.8}
                    >
                      {isFocused && (
                        <LinearGradient
                          colors={[polished.goldHi, polished.goldDeep]}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 0, y: 1 }}
                          style={tabStyles.activePill}
                        />
                      )}
                      {options.tabBarIcon && (
                        <View style={tabStyles.tabIcon}>
                          {options.tabBarIcon({
                            focused: isFocused,
                            color: isFocused ? activeColor : inactiveColor,
                            size: 22,
                          })}
                        </View>
                      )}
                      <Text style={[
                        tabStyles.tabLabel,
                        { color: isFocused ? activeColor : inactiveColor },
                      ]}>
                        {label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          );
        }}
        screenOptions={{
          headerShown: false,
        }}
      >
        <Tab.Screen
          name="Home"
          component={HomeScreen}
          options={{
            tabBarIcon: ({ color, size }) => <Ionicons name="home" size={size} color={color} />,
            tabBarLabel: 'Home',
          }}
        />
        <Tab.Screen
          name="Explore"
          component={ExploreScreen}
          options={{
            tabBarIcon: ({ color, size }) => <Ionicons name="search" size={size} color={color} />,
            tabBarLabel: 'Explore',
          }}
        />
        <Tab.Screen
          name="Events"
          component={EventsTab}
          options={{
            tabBarIcon: ({ color, size }) => <Ionicons name="calendar" size={size} color={color} />,
            tabBarLabel: 'Events',
          }}
        />
        <Tab.Screen
          name="Social"
          component={SocialTab}
          options={{
            tabBarIcon: ({ color, size }) => <Ionicons name="chatbubble" size={size} color={color} />,
            tabBarLabel: 'Social',
          }}
        />
        <Tab.Screen
          name="Profile"
          component={ProfileScreen}
          options={{
            tabBarIcon: ({ color, size }) => <Ionicons name="person" size={size} color={color} />,
            tabBarLabel: 'Profile',
          }}
        />
        <Tab.Screen
          name="News"
          component={NewsScreen}
          options={{
            tabBarButton: () => null,
          }}
        />
        <Tab.Screen
          name="ExploreArea"
          component={ExploreAreaScreen}
          options={{
            tabBarButton: () => null,
          }}
        />
        <Tab.Screen
          name="Discover"
          component={DiscoverScreen}
          options={{
            tabBarButton: () => null,
          }}
        />
        <Tab.Screen
          name="Traffic"
          component={TrafficScreen}
          options={{
            tabBarButton: () => null,
          }}
        />
        <Tab.Screen
          name="Search"
          component={SearchScreen}
          options={{
            tabBarButton: () => null,
          }}
        />
        <Tab.Screen
          name="Trending"
          component={TrendingScreen}
          options={{
            tabBarButton: () => null,
          }}
        />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

// Polished tabBar styles — kept outside the component so they don't recreate
// on every render. Capsule sits floating with backdrop blur emulated by a
// dark translucent fill + gold-tinted border.
const tabStyles = StyleSheet.create({
  wrap: {
    paddingHorizontal: 16,
    paddingTop: 8,
    backgroundColor: 'transparent',
  },
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(20,20,24,0.95)',
    borderColor: 'rgba(234,179,8,0.18)',
    borderWidth: 1,
    borderRadius: 22,
    padding: 6,
    shadowColor: '#000',
    shadowOpacity: 0.6,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    position: 'relative',
  },
  activePill: {
    position: 'absolute',
    top: 4,
    bottom: 4,
    left: 12,
    right: 12,
    borderRadius: 16,
    shadowColor: '#EAB308',
    shadowOpacity: 0.55,
    shadowRadius: 12,
    elevation: 6,
  },
  tabIcon: {
    marginBottom: 2,
  },
  tabLabel: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
});

/**
 * Replaces the app with an update prompt when this build is below the minimum
 * version an admin has set (lib/appVersion.ts). The app renders straight away
 * and the check runs alongside it, so a slow network never delays launch. It
 * runs again whenever the app returns to the foreground, because people leave
 * an app open for days.
 */
function UpdateGate({ children }: { children: ReactNode }) {
  const [check, setCheck] = useState<UpdateCheck>({ required: false });

  useEffect(() => {
    let cancelled = false;
    const run = () => {
      checkForRequiredUpdate().then((result) => {
        if (!cancelled) setCheck(result);
      });
    };
    run();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') run();
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, []);

  if (check.required) return <UpdateRequired storeUrl={check.storeUrl} message={check.message} />;
  return <>{children}</>;
}

export default function App() {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <ThemeProvider>
          <UpdateGate>
            <CreatePostModalProvider>
              <StoryCreatorProvider>
                <AppNavigator />
              </StoryCreatorProvider>
            </CreatePostModalProvider>
          </UpdateGate>
        </ThemeProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
