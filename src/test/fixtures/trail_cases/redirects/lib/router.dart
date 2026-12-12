import 'package:go_router/go_router.dart';

final router = GoRouter(
  redirect: (context, state) {
    // '/splash' and '/old' are only compared against: the redirect never sends anyone there.
    if (state.matchedLocation == '/splash') {
      return null;
    }
    if (!loggedIn) {
      return '/login';
    }
    return state.uri.path == '/old' ? '/new' : null;
  },
  routes: [
    GoRoute(path: '/splash', builder: (c, s) => const SplashPage()),
    GoRoute(path: '/login', builder: (c, s) => const LoginPage()),
    GoRoute(path: '/old', builder: (c, s) => const OldPage()),
    GoRoute(path: '/new', builder: (c, s) => const NewPage()),
    GoRoute(path: '/home', builder: (c, s) => const HomePage()),
    GoRoute(
      path: '/admin',
      redirect: (context, state) => state.uri.path != '/login' && isAdmin ? null : '/home',
      builder: (c, s) => const AdminPage(),
    ),
  ],
);

class SplashPage extends StatelessWidget {}
class LoginPage extends StatelessWidget {}
class OldPage extends StatelessWidget {}
class NewPage extends StatelessWidget {}
class HomePage extends StatelessWidget {}
class AdminPage extends StatelessWidget {}
