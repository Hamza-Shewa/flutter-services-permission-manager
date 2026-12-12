import 'package:go_router/go_router.dart';
import 'pages.dart';

String? authGuard(BuildContext context, GoRouterState state) {
  if (!Auth.loggedIn) {
    return '/login';
  }
  return null;
}

final router = GoRouter(
  redirect: (context, state) => authGuard(context, state),
  routes: [
    GoRoute(path: '/login', builder: (c, s) => const LoginPage()),
    GoRoute(path: '/home', builder: (c, s) => const HomePage()),
    GoRoute(path: '/admin', builder: (c, s) => const AdminPage(), redirect: _adminOnly),
    GoRoute(
      path: '/settings',
      builder: (c, s) => const SettingsPage(),
      redirect: (c, s) {
        final target = Auth.isAdmin ? '/admin' : '/home';
        return target;
      },
    ),
    GoRoute(
      path: '/profile',
      builder: (c, s) => const ProfilePage(),
      redirect: (c, s) {
        if (s.matchedLocation == '/admin') return null;
        switch (Auth.role) {
          case Role.guest:
            return '/login';
          default:
            return null;
        }
      },
    ),
  ],
);

String? _adminOnly(BuildContext c, GoRouterState s) => Auth.isAdmin ? null : '/home';
