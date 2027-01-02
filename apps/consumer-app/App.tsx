import { useEffect, useState, type ReactNode } from 'react';
import { NavigationContainer, useNavigationContainerRef } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppState } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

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
import { GlassTabBar } from './components/GlassTabBar';
import { UpdateRequired } from './components/UpdateRequired';
import { OfflineBanner } from './components/OfflineBanner';
import { AccountPausedGate } from './components/AccountPausedGate';
import { checkForRequiredUpdate, type UpdateCheck } from './lib/appVersion';
import { ThemeProvider } from './contexts/ThemeContext';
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
  const navigationRef = useNavigationContainerRef();

  // On every auth change, tag crash reports with the account (id only). The
  // push token is registered at startup and on sign-in only, not on the
  // hourly TOKEN_REFRESHED event; it is idempotent either way (UNIQUE(user_id,
  // expo_token)), and it never prompts (see lib/pushNotifications.ts).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (cancelled) return;
      identifyUser(session?.user?.id ?? null);
      if (session?.user) registerForPushNotifications(session.user.id);
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      identifyUser(session?.user?.id ?? null);
      if (event === 'SIGNED_IN' && session?.user) registerForPushNotifications(session.user.id);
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
        tabBar={(props) => <GlassTabBar {...props} />}
        screenOptions={{
          headerShown: false,
        }}
      >
        <Tab.Screen
          name="Home"
          component={HomeScreen}
          options={{
            tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'home' : 'home-outline'} size={size} color={color} />,
            tabBarLabel: 'Home',
          }}
        />
        <Tab.Screen
          name="Explore"
          component={ExploreScreen}
          options={{
            tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'search' : 'search-outline'} size={size} color={color} />,
            tabBarLabel: 'Explore',
          }}
        />
        <Tab.Screen
          name="Events"
          component={EventsTab}
          options={{
            tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'calendar' : 'calendar-outline'} size={size} color={color} />,
            tabBarLabel: 'Events',
          }}
        />
        <Tab.Screen
          name="Social"
          component={SocialTab}
          options={{
            tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'chatbubble' : 'chatbubble-outline'} size={size} color={color} />,
            tabBarLabel: 'Social',
          }}
        />
        <Tab.Screen
          name="Profile"
          component={ProfileScreen}
          options={{
            tabBarIcon: ({ color, size, focused }) => <Ionicons name={focused ? 'person' : 'person-outline'} size={size} color={color} />,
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
            {/* A paused account sees Reactivate instead of the app. */}
            <AccountPausedGate>
              <CreatePostModalProvider>
                <StoryCreatorProvider>
                  <AppNavigator />
                  <OfflineBanner />
                </StoryCreatorProvider>
              </CreatePostModalProvider>
            </AccountPausedGate>
          </UpdateGate>
        </ThemeProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}
