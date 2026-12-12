import 'package:go_router/go_router.dart';
import 'routes.dart';

final router = GoRouter(
  initialLocation: AppRoute.root.toPath,
  routes: [
    GoRoute(path: AppRoute.root.toPath, builder: (c, s) => const RootPage()),
    GoRoute(
      path: AppRoute.login.toPath,
      builder: (c, s) => const LoginPage(),
      routes: [
        GoRoute(path: AppRoute.details.toSubPath, builder: (c, s) => const DetailsPage()),
      ],
    ),
    GoRoute(path: Screen.home.location, name: Screen.home.routeName, builder: (c, s) => const HomePage()),
    GoRoute(path: Screen.profile.location, name: Screen.profile.routeName, builder: (c, s) => const ProfilePage()),
    GoRoute(path: Tab.feed.path, builder: (c, s) => const FeedPage()),
    GoRoute(path: Tab.search.path, builder: (c, s) => const SearchPage()),
  ],
);
